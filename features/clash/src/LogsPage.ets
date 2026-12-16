import type { LedgerLogEntry } from '@hmclash/clash-core';
import { COLORS, FONT, RADIUS, SPACING } from '@hmclash/shared';
import { appStore, type AppSnapshot } from './app-store';
import { StatusBadge } from './StatusBadge';

@Component
export struct LogsPage {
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

  private timeLabel(at: number): string {
    if (at <= 0) return '-';
    return new Date(at).toISOString().substring(11, 19);
  }

  private logKey(entry: LedgerLogEntry, index: number): string {
    return `${entry.sessionId ?? ''}/${entry.seq}/${entry.at}/${index}`;
  }

  private tone(level: string): string {
    const normalized = level.toLowerCase();
    if (normalized === 'error') return 'danger';
    if (normalized === 'warn' || normalized === 'warning') return 'warning';
    return 'neutral';
  }

  build() {
    Column({ space: SPACING.md }) {
      Row({ space: SPACING.sm }) {
        StatusBadge({ text: `${this.state.kernelLogs.length} 条日志（上限 500）`, tone: 'neutral' })
        Blank()
        Button('导出')
          .fontSize(FONT.sm)
          .height(34)
          .borderRadius(RADIUS.sm)
          .backgroundColor(COLORS.primarySoft)
          .fontColor(COLORS.primary)
          .onClick(() => {
            void appStore().exportKernelLogs();
          })
        Button('清空')
          .fontSize(FONT.sm)
          .height(34)
          .borderRadius(RADIUS.sm)
          .backgroundColor(COLORS.dangerSoft)
          .fontColor(COLORS.danger)
          .onClick(() => {
            void appStore().clearKernelLogs();
          })
      }.width('100%')

      if (this.state.message.length > 0) {
        Text(this.state.message)
          .fontSize(FONT.sm)
          .fontColor(this.state.messageIsError ? COLORS.danger : COLORS.textSecondary)
          .width('100%')
      }

      if (this.state.kernelLogs.length === 0) {
        Text('暂无内核日志；连接 VPN 并产生流量后在此显示，持久化保留最近 500 条/7 天。')
          .fontSize(FONT.sm)
          .fontColor(COLORS.textFaint)
          .width('100%')
          .padding(SPACING.xl)
          .borderRadius(RADIUS.lg)
          .backgroundColor(COLORS.card)
          .border({ width: 1, color: COLORS.border })
      } else {
        List({ space: SPACING.sm }) {
          ForEach(
            this.state.kernelLogs.slice().reverse(),
            (entry: LedgerLogEntry, index: number) => {
              ListItem() {
                Column({ space: SPACING.xs }) {
                  Row({ space: SPACING.sm }) {
                    Text(this.timeLabel(entry.at))
                      .fontSize(FONT.xs)
                      .fontColor(COLORS.textMuted)
                    StatusBadge({ text: entry.level.toUpperCase(), tone: this.tone(entry.level) })
                    Text(entry.target)
                      .fontSize(FONT.xs)
                      .fontColor(COLORS.textSecondary)
                      .maxLines(1)
                      .textOverflow({ overflow: TextOverflow.Ellipsis })
                      .layoutWeight(1)
                  }.width('100%')
                  Text(entry.message)
                    .fontSize(FONT.sm)
                    .fontColor(COLORS.textBody)
                    .width('100%')
                }
                .width('100%')
                .padding(SPACING.md)
                .borderRadius(RADIUS.md)
                .backgroundColor(COLORS.card)
                .border({ width: 1, color: COLORS.border })
              }
            },
            (entry: LedgerLogEntry, index: number) => this.logKey(entry, index),
          )
        }
        .width('100%')
        .layoutWeight(1)
      }
    }
    .width('100%')
    .height('100%')
    .padding(SPACING.lg)
    .alignItems(HorizontalAlign.Start)
    .backgroundColor(COLORS.background)
  }
}
