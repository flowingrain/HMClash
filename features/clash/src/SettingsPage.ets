import {
  COLORS,
  FONT,
  RADIUS,
  SPACING,
  SETTINGS_INFO,
  TRAFFIC_RETENTION_OPTIONS,
  describeError,
} from '@hmclash/shared';
import type { SettingsInfoItem } from '@hmclash/shared';
import { appStore, type AppSnapshot } from './app-store';
import { StatusBadge } from './StatusBadge';
import { trafficService } from './traffic-service';
import {
  getSubscriptionScheduleStatus,
  loadSubscriptionScheduleStatus,
} from './subscription-scheduler';

@Component
export struct SettingsPage {
  @State state: AppSnapshot = appStore().snapshot();
  @State retentionDays: number = 30;
  @State retentionLoaded: boolean = false;
  @State settingsMessage: string = '';
  @State settingsError: boolean = false;
  @State pendingClear: boolean = false;
  @State clearing: boolean = false;
  @State dnsText: string = '';
  @State scheduleStatus: string = getSubscriptionScheduleStatus();

  private listener: (snapshot: AppSnapshot) => void = (snapshot: AppSnapshot): void => {
    this.state = snapshot;
    this.scheduleStatus = getSubscriptionScheduleStatus();
  };

  aboutToAppear(): void {
    appStore().subscribe(this.listener);
    void this.loadRetention();
    void this.refreshScheduleStatus();
  }

  private async refreshScheduleStatus(): Promise<void> {
    this.scheduleStatus = await loadSubscriptionScheduleStatus();
  }

  aboutToDisappear(): void {
    appStore().unsubscribe(this.listener);
  }

  private async loadRetention(): Promise<void> {
    try {
      this.retentionDays = await trafficService().retentionDays();
      this.retentionLoaded = true;
    } catch (error) {
      this.retentionLoaded = false;
    }
  }

  private async chooseRetention(days: number): Promise<void> {
    this.settingsMessage = '';
    this.settingsError = false;
    try {
      await trafficService().setRetentionDays(days);
      this.retentionDays = await trafficService().retentionDays();
      this.retentionLoaded = true;
      this.settingsMessage = `流量历史保留期已设为 ${this.retentionDays} 天`;
    } catch (error) {
      this.settingsError = true;
      this.settingsMessage = `设置保留期失败：${describeError(error)}`;
    }
  }

  private async confirmClear(): Promise<void> {
    if (this.clearing) return;
    this.pendingClear = false;
    this.clearing = true;
    this.settingsMessage = '';
    this.settingsError = false;
    try {
      await trafficService().clearAll();
      this.settingsMessage = '已清空本地流量历史';
    } catch (error) {
      this.settingsError = true;
      this.settingsMessage = `清空流量历史失败：${describeError(error)}`;
    } finally {
      this.clearing = false;
    }
  }

  private retentionButtonBackground(days: number): string {
    return this.retentionDays === days ? COLORS.primary : COLORS.primarySoft;
  }

  private retentionButtonForeground(days: number): string {
    return this.retentionDays === days ? COLORS.onPrimary : COLORS.primary;
  }

  @Builder
  sectionTitle(text: string) {
    Text(text)
      .fontSize(FONT.xs)
      .fontColor(COLORS.textMuted)
      .width('100%')
      .padding({ top: SPACING.sm })
  }

  build() {
    Scroll() {
      Column({ space: SPACING.md }) {
        this.sectionTitle('连接与订阅')
        ForEach(
          SETTINGS_INFO.slice(),
          (item: SettingsInfoItem) => {
            Column({ space: SPACING.xs }) {
              Text(item.label)
                .fontSize(FONT.lg)
                .fontWeight(FontWeight.Medium)
                .fontColor(COLORS.textPrimary)
                .width('100%')
              Text(item.value)
                .fontSize(FONT.sm)
                .fontColor(COLORS.textSecondary)
                .width('100%')
            }
            .width('100%')
            .padding(SPACING.lg)
            .borderRadius(RADIUS.md)
            .backgroundColor(COLORS.card)
            .border({ width: 1, color: COLORS.border })
          },
          (item: SettingsInfoItem) => item.id,
        )

        this.sectionTitle('数据管理')
        Column({ space: SPACING.sm }) {
          Row({ space: SPACING.sm }) {
            Text('流量历史保留期')
              .fontSize(FONT.lg)
              .fontWeight(FontWeight.Medium)
              .fontColor(COLORS.textPrimary)
              .layoutWeight(1)
            StatusBadge({
              text: this.retentionLoaded ? `${this.retentionDays} 天` : '未加载',
              tone: 'primary',
            })
          }.width('100%')
          Text('超过保留期的流量汇总与连接明细会在写入与启动时自动清理。')
            .fontSize(FONT.sm)
            .fontColor(COLORS.textSecondary)
            .width('100%')
          Row({ space: SPACING.sm }) {
            ForEach(
              TRAFFIC_RETENTION_OPTIONS.slice(),
              (days: number) => {
                Button(`${days} 天`)
                  .fontSize(FONT.sm)
                  .height(36)
                  .borderRadius(RADIUS.pill)
                  .layoutWeight(1)
                  .backgroundColor(this.retentionButtonBackground(days))
                  .fontColor(this.retentionButtonForeground(days))
                  .enabled(this.retentionLoaded)
                  .onClick(() => {
                    this.chooseRetention(days);
                  })
              },
              (days: number) => String(days),
            )
          }.width('100%')
        }
        .width('100%')
        .padding(SPACING.lg)
        .borderRadius(RADIUS.md)
        .backgroundColor(COLORS.card)
        .border({ width: 1, color: COLORS.border })

        Column({ space: SPACING.sm }) {
          Row({ space: SPACING.sm }) {
            Text('清理流量历史')
              .fontSize(FONT.lg)
              .fontWeight(FontWeight.Medium)
              .fontColor(COLORS.textPrimary)
              .layoutWeight(1)
            Button(this.clearing ? '清理中…' : '清理')
              .fontSize(FONT.sm)
              .height(36)
              .borderRadius(RADIUS.sm)
              .backgroundColor(COLORS.dangerSoft)
              .fontColor(COLORS.danger)
              .enabled(!this.clearing)
              .onClick(() => {
                this.pendingClear = true;
              })
          }.width('100%')
          Text('删除本地 RDB 中已记录的历史流量汇总与连接明细；不影响当前 VPN 连接。')
            .fontSize(FONT.sm)
            .fontColor(COLORS.textSecondary)
            .width('100%')
          if (this.pendingClear) {
            Row({ space: SPACING.sm }) {
              Text('确认清空全部流量历史？')
                .fontSize(FONT.sm)
                .fontColor(COLORS.danger)
                .layoutWeight(1)
              Button('确认清空')
                .fontSize(FONT.sm)
                .height(36)
                .borderRadius(RADIUS.sm)
                .backgroundColor(COLORS.danger)
                .fontColor(COLORS.onPrimary)
                .onClick(() => {
                  this.confirmClear();
                })
              Button('取消')
                .fontSize(FONT.sm)
                .height(36)
                .borderRadius(RADIUS.sm)
                .backgroundColor(COLORS.neutralSoft)
                .fontColor(COLORS.textSecondary)
                .onClick(() => {
                  this.pendingClear = false;
                })
            }.width('100%')
          }
          if (this.settingsMessage.length > 0) {
            Text(this.settingsMessage)
              .fontSize(FONT.sm)
              .fontColor(this.settingsError ? COLORS.danger : COLORS.success)
              .width('100%')
          }
        }
        .width('100%')
        .padding(SPACING.lg)
        .borderRadius(RADIUS.md)
        .backgroundColor(COLORS.card)
        .border({ width: 1, color: COLORS.border })

        this.sectionTitle('网络设置（真实下发内核）')
        Column({ space: SPACING.sm }) {
          Text(`IPv6：${this.state.networkSettings.ipv6 === null ? '沿用订阅' : this.state.networkSettings.ipv6 ? '开启' : '关闭'}`)
            .fontSize(FONT.base)
            .fontColor(COLORS.textPrimary)
            .width('100%')
          Row({ space: SPACING.sm }) {
            Button('沿用订阅')
              .fontSize(FONT.sm)
              .height(34)
              .borderRadius(RADIUS.sm)
              .backgroundColor(this.state.networkSettings.ipv6 === null ? COLORS.primary : COLORS.primarySoft)
              .fontColor(this.state.networkSettings.ipv6 === null ? COLORS.onPrimary : COLORS.primary)
              .onClick(() => {
                void appStore().saveNetworkSettings(null, this.dnsText.length > 0 ? this.dnsText : this.state.networkSettings.customDns);
              })
            Button('开启 IPv6')
              .fontSize(FONT.sm)
              .height(34)
              .borderRadius(RADIUS.sm)
              .backgroundColor(this.state.networkSettings.ipv6 === true ? COLORS.primary : COLORS.primarySoft)
              .fontColor(this.state.networkSettings.ipv6 === true ? COLORS.onPrimary : COLORS.primary)
              .onClick(() => {
                void appStore().saveNetworkSettings(true, this.dnsText.length > 0 ? this.dnsText : this.state.networkSettings.customDns);
              })
            Button('关闭 IPv6')
              .fontSize(FONT.sm)
              .height(34)
              .borderRadius(RADIUS.sm)
              .backgroundColor(this.state.networkSettings.ipv6 === false ? COLORS.primary : COLORS.primarySoft)
              .fontColor(this.state.networkSettings.ipv6 === false ? COLORS.onPrimary : COLORS.primary)
              .onClick(() => {
                void appStore().saveNetworkSettings(false, this.dnsText.length > 0 ? this.dnsText : this.state.networkSettings.customDns);
              })
          }.width('100%')
          Text('默认策略：订阅未提供规则时，国内目标直连、国外目标代理，DNS 由 HMClash 自动管理；自定义 DNS 为高级覆盖。')
            .fontSize(FONT.xs)
            .fontColor(COLORS.textFaint)
            .width('100%')
          TextInput({ placeholder: '高级：自定义 DNS（逗号分隔；留空使用自动默认 DNS）', text: this.dnsText })
            .width('100%')
            .height(44)
            .fontSize(FONT.base)
            .borderRadius(RADIUS.sm)
            .backgroundColor(COLORS.card)
            .onChange((value: string) => {
              this.dnsText = value;
            })
          Button('应用自定义 DNS 并重连生效')
            .fontSize(FONT.sm)
            .height(36)
            .borderRadius(RADIUS.sm)
            .backgroundColor(COLORS.primarySoft)
            .fontColor(COLORS.primary)
            .onClick(() => {
              void appStore().saveNetworkSettings(this.state.networkSettings.ipv6, this.dnsText);
            })
          Text(`订阅刷新调度：${this.scheduleStatus}（前台定时/恢复检查 + WorkScheduler 持久化后台任务；调度由系统决定，不保证精确六小时执行）`)
            .fontSize(FONT.xs)
            .fontColor(COLORS.textMuted)
            .width('100%')
          if (this.state.message.length > 0) {
            Text(this.state.message)
              .fontSize(FONT.sm)
              .fontColor(this.state.messageIsError ? COLORS.danger : COLORS.success)
              .width('100%')
          }
        }
        .width('100%')
        .padding(SPACING.lg)
        .borderRadius(RADIUS.md)
        .backgroundColor(COLORS.card)
        .border({ width: 1, color: COLORS.border })

        this.sectionTitle('关于')
        Row({ space: SPACING.md }) {
          Text('H')
            .fontSize(FONT.xl)
            .fontWeight(FontWeight.Bold)
            .fontColor(COLORS.onPrimary)
            .width(44)
            .height(44)
            .borderRadius(RADIUS.sm)
            .backgroundColor(COLORS.primary)
            .textAlign(TextAlign.Center)
          Column({ space: 2 }) {
            Text('HMClash')
              .fontSize(FONT.xl)
              .fontWeight(FontWeight.Bold)
              .fontColor(COLORS.textPrimary)
            Text('HarmonyOS · Clash 客户端')
              .fontSize(FONT.sm)
              .fontColor(COLORS.textSecondary)
          }.alignItems(HorizontalAlign.Start)
        }
        .width('100%')
        .padding(SPACING.lg)
        .borderRadius(RADIUS.md)
        .backgroundColor(COLORS.card)
        .border({ width: 1, color: COLORS.border })

        Text('仅展示当前已接线的能力说明；DNS、主题、语言、通知、启动行为等未接线设置不在此页展示。')
          .fontSize(FONT.xs)
          .fontColor(COLORS.textFaint)
          .width('100%')
      }
      .width('100%')
      .padding(SPACING.lg)
      .alignItems(HorizontalAlign.Start)
    }
    .width('100%')
    .height('100%')
    .scrollBar(BarState.Auto)
    .backgroundColor(COLORS.background)
  }
}
