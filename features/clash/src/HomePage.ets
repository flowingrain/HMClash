import type { ClashProfile, SelectionGroup, SelectionOption } from '@hmclash/clash-core';
import {
  COLORS,
  FONT,
  RADIUS,
  SPACING,
  formatBytes,
  formatDuration,
  formatOptionDelay,
  formatRate,
  formatTimestamp,
  navEntryGlyph,
} from '@hmclash/shared';
import { appStore, type AppSnapshot } from './app-store';
import { StatusBadge } from './StatusBadge';

@Component
export struct HomePage {
  @State state: AppSnapshot = appStore().snapshot();

  private listener: (snapshot: AppSnapshot) => void = (snapshot: AppSnapshot): void => {
    this.state = snapshot;
  };

  aboutToAppear(): void {
    appStore().subscribe(this.listener);
  }

  aboutToDisappear(): void {
    appStore().unsubscribe(this.listener);
  }

  private phaseLabel(): string {
    switch (this.state.vpn.phase) {
      case 'preparing':
        return '正在连接…';
      case 'connected':
        return '已连接';
      case 'stopping':
        return '正在断开…';
      case 'failed':
        return '连接失败';
      default:
        return '未连接';
    }
  }

  private phaseTone(): string {
    if (this.state.vpn.phase === 'connected') return 'success';
    if (this.state.vpn.phase === 'failed') return 'danger';
    if (this.state.vpn.phase === 'preparing' || this.state.vpn.phase === 'stopping') return 'warning';
    return 'neutral';
  }

  private actionLabel(): string {
    if (this.state.vpn.phase === 'preparing') return '正在连接…';
    if (this.state.vpn.phase === 'stopping') return '正在断开…';
    if (this.state.vpn.phase === 'connected') return '断开连接';
    return '连接 VPN';
  }

  private modeLabel(mode: string): string {
    if (mode === 'global') return '全局';
    if (mode === 'direct') return '直连';
    return '规则';
  }

  private modeButtonBackground(active: boolean): string {
    return active ? COLORS.primary : COLORS.primarySoft;
  }

  private modeButtonForeground(active: boolean): string {
    return active ? COLORS.onPrimary : COLORS.primary;
  }

  private switchColor(): string {
    if (this.state.switchState === 'success') return COLORS.success;
    if (this.state.switchState === 'failed') return COLORS.danger;
    if (this.state.switchState === 'switching') return COLORS.warning;
    return COLORS.textSecondary;
  }

  private activeNodeGroup(): SelectionGroup | null {
    for (const group of this.state.nodeGroups) {
      if (group.name === this.state.activeGroup) return group;
    }
    return null;
  }

  private selectedOption(): SelectionOption | null {
    const group = this.activeNodeGroup();
    if (group === null) return null;
    for (const option of group.options) {
      if (option.name === group.selected) return option;
    }
    return null;
  }

  private nodeSummary(): string {
    const group = this.activeNodeGroup();
    if (group === null) {
      return this.state.nodeHint.length > 0 ? this.state.nodeHint : '暂无当前节点';
    }
    return `${group.name} · ${group.selected}`;
  }

  private nodeSummaryDelay(): string {
    const option = this.selectedOption();
    if (option === null) return '';
    return formatOptionDelay(option.testable, this.state.testingDelays, this.state.delayOutcomes[option.name]);
  }

  private nodeSummaryDelayTone(): string {
    const option = this.selectedOption();
    if (option === null || !option.testable) return 'neutral';
    if (this.state.testingDelays) return 'primary';
    const outcome = this.state.delayOutcomes[option.name];
    if (outcome === undefined) return 'neutral';
    if (outcome.state === 'success') return 'success';
    if (outcome.state === 'timeout') return 'warning';
    return 'danger';
  }

  private activeProfile(): ClashProfile | null {
    if (this.state.activeId === null) return null;
    for (const profile of this.state.profiles) {
      if (profile.id === this.state.activeId) return profile;
    }
    return null;
  }

  private profileSummaryTitle(): string {
    const profile = this.activeProfile();
    if (profile === null) {
      return this.state.profiles.length > 0 ? '未选择配置' : '尚未导入配置';
    }
    return profile.name;
  }

  private profileSummaryDetail(): string {
    const profile = this.activeProfile();
    if (profile === null) {
      return this.state.profiles.length > 0 ? '前往配置页选择一份配置' : '前往配置页导入订阅或分享链接';
    }
    if (profile.url !== undefined && profile.url.length > 0) {
      return `更新 ${formatTimestamp(profile.updatedAt ?? profile.createdAt)} · 订阅`;
    }
    return `${formatTimestamp(profile.createdAt)} · 手动导入`;
  }

  private activeConnectionCount(): number {
    let count = 0;
    for (const record of this.state.connectionRecords) {
      if (!record.closed) count += 1;
    }
    return count;
  }

  private closedConnectionCount(): number {
    let count = 0;
    for (const record of this.state.connectionRecords) {
      if (record.closed) count += 1;
    }
    return count;
  }

  private connectionSummary(): string {
    if (!this.state.connectionsLoaded) {
      return this.state.vpn.phase === 'connected' ? '查看真实连接' : '连接后可查看';
    }
    return `${this.activeConnectionCount()} 活动 · ${this.closedConnectionCount()} 关闭`;
  }

  @Builder
  quickTile(glyph: string, title: string, detail: string, page: 'connections' | 'traffic' | 'rules') {
    Column({ space: SPACING.xs }) {
      Text(glyph)
        .fontSize(20)
        .lineHeight(24)
        .fontColor(COLORS.primary)
        .width(36)
        .height(24)
        .textAlign(TextAlign.Start)
      Text(title)
        .fontSize(FONT.lg)
        .fontWeight(FontWeight.Medium)
        .fontColor(COLORS.textPrimary)
        .width('100%')
      Text(detail)
        .fontSize(FONT.xs)
        .fontColor(COLORS.textMuted)
        .width('100%')
        .maxLines(2)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
    }
    .alignItems(HorizontalAlign.Start)
    .layoutWeight(1)
    .padding(SPACING.md)
    .borderRadius(RADIUS.md)
    .backgroundColor(COLORS.card)
    .border({ width: 1, color: COLORS.border })
    .onClick(() => {
      appStore().setCurrentPage(page);
    })
  }

  build() {
    Scroll() {
      Column({ space: SPACING.lg }) {
        // 连接状态卡
        Column({ space: SPACING.md }) {
          Row({ space: SPACING.sm }) {
            StatusBadge({ text: this.phaseLabel(), tone: this.phaseTone() })
            Blank()
            Text(`节点 ${this.state.proxies} · 规则 ${this.state.rules.length}`)
              .fontSize(FONT.sm)
              .fontColor(COLORS.textMuted)
          }.width('100%')

          Text(formatDuration(this.state.vpn.elapsedMs))
            .fontSize(FONT.timer)
            .fontWeight(FontWeight.Medium)
            .fontColor(COLORS.textPrimary)
            .width('100%')

          Row({ space: SPACING.md }) {
            Column({ space: 2 }) {
              Text('实时上行').fontSize(FONT.xs).fontColor(COLORS.textMuted)
              Text(formatRate(this.state.vpn.txBytesPerSecond))
                .fontSize(FONT.lg)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.state.vpn.phase === 'connected' ? COLORS.primary : COLORS.textFaint)
            }
            .alignItems(HorizontalAlign.Start)
            .layoutWeight(1)
            Column({ space: 2 }) {
              Text('实时下行').fontSize(FONT.xs).fontColor(COLORS.textMuted)
              Text(formatRate(this.state.vpn.rxBytesPerSecond))
                .fontSize(FONT.lg)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.state.vpn.phase === 'connected' ? COLORS.primary : COLORS.textFaint)
            }
            .alignItems(HorizontalAlign.Start)
            .layoutWeight(1)
          }.width('100%')

          Text(`累计  ↑ ${formatBytes(this.state.vpn.txBytes)}  ↓ ${formatBytes(this.state.vpn.rxBytes)}`)
            .fontSize(FONT.sm)
            .fontColor(COLORS.textMuted)
            .width('100%')

          Row({ space: SPACING.sm }) {
            Button('规则')
              .fontSize(FONT.sm)
              .height(36)
              .borderRadius(RADIUS.pill)
              .layoutWeight(1)
              .backgroundColor(this.modeButtonBackground(this.state.mode === 'rule'))
              .fontColor(this.modeButtonForeground(this.state.mode === 'rule'))
              .enabled(this.state.activeId !== null && !appStore().controlsBusy())
              .onClick(() => {
                appStore().changeMode('rule');
              })
            Button('全局')
              .fontSize(FONT.sm)
              .height(36)
              .borderRadius(RADIUS.pill)
              .layoutWeight(1)
              .backgroundColor(this.modeButtonBackground(this.state.mode === 'global'))
              .fontColor(this.modeButtonForeground(this.state.mode === 'global'))
              .enabled(this.state.activeId !== null && !appStore().controlsBusy())
              .onClick(() => {
                appStore().changeMode('global');
              })
            Button('直连')
              .fontSize(FONT.sm)
              .height(36)
              .borderRadius(RADIUS.pill)
              .layoutWeight(1)
              .backgroundColor(this.modeButtonBackground(this.state.mode === 'direct'))
              .fontColor(this.modeButtonForeground(this.state.mode === 'direct'))
              .enabled(this.state.activeId !== null && !appStore().controlsBusy())
              .onClick(() => {
                appStore().changeMode('direct');
              })
          }.width('100%')

          if (this.state.switchText.length > 0) {
            Text(this.state.switchText)
              .fontSize(FONT.sm)
              .fontColor(this.switchColor())
              .width('100%')
          }
        }
        .width('100%')
        .padding(SPACING.xl)
        .borderRadius(RADIUS.lg)
        .backgroundColor(COLORS.hero)
        .border({ width: 1, color: COLORS.border })

        Button(this.actionLabel())
          .width('100%')
          .height(52)
          .borderRadius(RADIUS.md)
          .backgroundColor(this.state.vpn.phase === 'connected' ? COLORS.danger : COLORS.primary)
          .fontColor(COLORS.onPrimary)
          .enabled(!appStore().controlsBusy())
          .onClick(() => {
            appStore().toggleVpn();
          })

        if (this.state.vpn.lastError !== null) {
          Column({ space: SPACING.xs }) {
            Text(this.state.vpn.lastError ?? '')
              .fontSize(FONT.sm)
              .fontColor(COLORS.danger)
              .width('100%')
          }
          .width('100%')
          .padding(SPACING.md)
          .borderRadius(RADIUS.md)
          .backgroundColor(COLORS.dangerSoft)
        }
        if (this.state.message.length > 0) {
          Text(this.state.message)
            .fontSize(FONT.sm)
            .fontColor(this.state.messageIsError ? COLORS.danger : COLORS.warning)
            .width('100%')
            .padding(SPACING.md)
            .borderRadius(RADIUS.md)
            .backgroundColor(this.state.messageIsError ? COLORS.dangerSoft : COLORS.warningSoft)
        }

        // 快捷入口
        Row({ space: SPACING.sm }) {
          this.quickTile(navEntryGlyph('connections'), '连接', this.connectionSummary(), 'connections')
          this.quickTile(navEntryGlyph('traffic'), '流量', '统计与历史', 'traffic')
          this.quickTile(navEntryGlyph('rules'), '规则', `${this.state.rules.length} 条规则`, 'rules')
        }.width('100%').alignItems(VerticalAlign.Top)

        // 当前节点卡片
        Row({ space: SPACING.sm }) {
          Column({ space: 2 }) {
            Text('当前节点').fontSize(FONT.xs).fontColor(COLORS.textMuted)
            Text(this.nodeSummary())
              .fontSize(FONT.lg)
              .fontColor(COLORS.textBody)
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
          }.alignItems(HorizontalAlign.Start).layoutWeight(1)
          if (this.nodeSummaryDelay().length > 0) {
            StatusBadge({ text: this.nodeSummaryDelay(), tone: this.nodeSummaryDelayTone() })
          }
          Text('›').fontSize(FONT.xl).fontColor(COLORS.textFaint)
        }
        .width('100%')
        .padding(SPACING.lg)
        .borderRadius(RADIUS.md)
        .backgroundColor(COLORS.card)
        .border({ width: 1, color: COLORS.border })
        .onClick(() => {
          appStore().setCurrentPage('proxies');
        })

        // 当前配置卡片
        Row({ space: SPACING.sm }) {
          Column({ space: 2 }) {
            Text('当前配置').fontSize(FONT.xs).fontColor(COLORS.textMuted)
            Text(this.profileSummaryTitle())
              .fontSize(FONT.lg)
              .fontColor(COLORS.textBody)
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
            Text(this.profileSummaryDetail())
              .fontSize(FONT.xs)
              .fontColor(COLORS.textFaint)
              .maxLines(1)
          }.alignItems(HorizontalAlign.Start).layoutWeight(1)
          Text('›').fontSize(FONT.xl).fontColor(COLORS.textFaint)
        }
        .width('100%')
        .padding(SPACING.lg)
        .borderRadius(RADIUS.md)
        .backgroundColor(COLORS.card)
        .border({ width: 1, color: COLORS.border })
        .onClick(() => {
          appStore().setCurrentPage('profiles');
        })
      }
      .width('100%')
      .padding({ left: SPACING.lg, right: SPACING.lg, top: SPACING.lg, bottom: SPACING.xxl })
      .alignItems(HorizontalAlign.Start)
    }
    .width('100%')
    .height('100%')
    .scrollBar(BarState.Auto)
    .backgroundColor(COLORS.background)
  }
}
