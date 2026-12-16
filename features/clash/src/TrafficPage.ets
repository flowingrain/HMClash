import {
  COLORS,
  FONT,
  RADIUS,
  SPACING,
  formatBytes,
  formatTimestamp,
  hostSourceLabel,
} from '@hmclash/shared';
import type {
  TrafficDayTotal,
  TrafficHourTotal,
  TrafficLedgerTotals,
  TrafficNodeTotal,
  TrafficTargetTotal,
} from '@hmclash/storage';
import { summarizeTrafficLedger } from '@hmclash/storage';
import { appStore, type AppSnapshot, type TrafficRangeKey } from './app-store';
import { StatusBadge } from './StatusBadge';

const RANGE_OPTIONS: readonly TrafficRangeKey[] = ['today', '7d', '30d', 'all'];

@Component
export struct TrafficPage {
  @State state: AppSnapshot = appStore().snapshot();

  private listener: (snapshot: AppSnapshot) => void = (snapshot: AppSnapshot): void => {
    this.state = snapshot;
  };

  aboutToAppear(): void {
    appStore().subscribe(this.listener);
    if (!this.state.loadingTraffic) {
      appStore().refreshTraffic();
    }
  }

  aboutToDisappear(): void {
    appStore().unsubscribe(this.listener);
  }

  private rangeLabel(range: TrafficRangeKey): string {
    if (range === 'today') return '今日';
    if (range === '7d') return '7 天';
    if (range === '30d') return '30 天';
    return '全部';
  }

  private rangeBackground(range: TrafficRangeKey): string {
    return this.state.trafficRange === range ? COLORS.primary : COLORS.primarySoft;
  }

  private rangeForeground(range: TrafficRangeKey): string {
    return this.state.trafficRange === range ? COLORS.onPrimary : COLORS.primary;
  }

  private totals(): TrafficLedgerTotals {
    return summarizeTrafficLedger(this.state.trafficSnapshot);
  }

  private flowTotal(up: number, down: number): string {
    return formatBytes(up + down);
  }

  private flowDetail(up: number, down: number): string {
    return `↑ ${formatBytes(up)}  ↓ ${formatBytes(down)}`;
  }

  private nodeName(node: string): string {
    return node.length > 0 ? node : '未知节点';
  }

  private sourceTone(source: string): string {
    if (source === 'ip') return 'neutral';
    if (source === 'sni') return 'primary';
    if (source === 'http_host') return 'success';
    return 'warning';
  }

  private dayLabel(day: string): string {
    return day.length > 0 ? day : '未知日期';
  }

  private hourLabel(hourStart: number): string {
    return formatTimestamp(hourStart);
  }

  private dailyRows(): TrafficDayTotal[] {
    return this.state.trafficSnapshot.daily.slice().reverse();
  }

  private hourlyRows(): TrafficHourTotal[] {
    return this.state.trafficSnapshot.hourly.slice().reverse().slice(0, 48);
  }

  private nodeRows(): TrafficNodeTotal[] {
    return this.state.trafficSnapshot.nodes.slice();
  }

  private targetRows(): TrafficTargetTotal[] {
    return this.state.trafficSnapshot.targets.slice();
  }

  private hasData(): boolean {
    return this.state.trafficSnapshot.categories.length > 0;
  }

  @Builder
  statCard(title: string, value: string, detail: string, valueColor: string, bgColor: string) {
    Column({ space: SPACING.xs }) {
      Text(title).fontSize(FONT.xs).fontColor(COLORS.textMuted)
      Text(value)
        .fontSize(FONT.xl)
        .fontWeight(FontWeight.Bold)
        .fontColor(valueColor)
      Text(detail).fontSize(FONT.xs).fontColor(COLORS.textMuted)
    }
    .alignItems(HorizontalAlign.Start)
    .layoutWeight(1)
    .padding(SPACING.md)
    .borderRadius(RADIUS.md)
    .backgroundColor(bgColor)
    .border({ width: 1, color: COLORS.border })
  }

  @Builder
  sectionTitle(text: string) {
    Text(text)
      .fontSize(FONT.lg)
      .fontWeight(FontWeight.Medium)
      .fontColor(COLORS.textPrimary)
      .width('100%')
  }

  build() {
    Scroll() {
      Column({ space: SPACING.md }) {
        Row({ space: SPACING.sm }) {
          ForEach(
            RANGE_OPTIONS.slice(),
            (range: TrafficRangeKey) => {
              Button(this.rangeLabel(range))
                .fontSize(FONT.sm)
                .height(36)
                .borderRadius(RADIUS.pill)
                .layoutWeight(1)
                .backgroundColor(this.rangeBackground(range))
                .fontColor(this.rangeForeground(range))
                .enabled(!this.state.loadingTraffic)
                .onClick(() => {
                  appStore().setTrafficRange(range);
                })
            },
            (range: TrafficRangeKey) => range,
          )
          Button(this.state.loadingTraffic ? '…' : '刷新')
            .fontSize(FONT.sm)
            .height(36)
            .width(60)
            .borderRadius(RADIUS.pill)
            .backgroundColor(COLORS.successSoft)
            .fontColor(COLORS.success)
            .enabled(!this.state.loadingTraffic)
            .onClick(() => {
              appStore().refreshTraffic();
            })
        }.width('100%')

        if (this.state.trafficError.length > 0) {
          Text(this.state.trafficError)
            .fontSize(FONT.sm)
            .fontColor(COLORS.danger)
            .width('100%')
            .padding(SPACING.md)
            .borderRadius(RADIUS.md)
            .backgroundColor(COLORS.dangerSoft)
        }

        if (this.state.loadingTraffic && !this.state.trafficLoaded) {
          Text('正在读取流量账本…')
            .fontSize(FONT.sm)
            .fontColor(COLORS.textFaint)
            .width('100%')
            .padding(SPACING.lg)
        } else if (this.state.trafficLoaded && !this.hasData()) {
          Column({ space: SPACING.xs }) {
            Text('暂无流量记录').fontSize(FONT.lg).fontColor(COLORS.textSecondary)
            Text('连接 VPN 产生流量后，这里会按所选时间范围汇总历史记录。')
              .fontSize(FONT.sm)
              .fontColor(COLORS.textFaint)
          }
          .width('100%')
          .padding(SPACING.xl)
          .borderRadius(RADIUS.lg)
          .backgroundColor(COLORS.card)
          .border({ width: 1, color: COLORS.border })
        }

        if (this.hasData()) {
          Row({ space: SPACING.sm }) {
            this.statCard(
              '总流量（实际）',
              this.flowTotal(this.totals().totalUpload, this.totals().totalDownload),
              this.flowDetail(this.totals().totalUpload, this.totals().totalDownload),
              COLORS.textPrimary,
              COLORS.hero,
            )
            this.statCard(
              '代理',
              this.flowTotal(this.totals().proxyUpload, this.totals().proxyDownload),
              this.flowDetail(this.totals().proxyUpload, this.totals().proxyDownload),
              COLORS.primary,
              COLORS.card,
            )
          }.width('100%').alignItems(VerticalAlign.Top)

          Row({ space: SPACING.sm }) {
            this.statCard(
              '直连',
              this.flowTotal(this.totals().directUpload, this.totals().directDownload),
              this.flowDetail(this.totals().directUpload, this.totals().directDownload),
              COLORS.success,
              COLORS.card,
            )
            this.statCard(
              '拒绝 / blocked',
              this.flowTotal(this.totals().blockedUpload, this.totals().blockedDownload),
              `${this.flowDetail(this.totals().blockedUpload, this.totals().blockedDownload)} · 不计入实际总流量`,
              COLORS.danger,
              COLORS.dangerSoft,
            )
          }.width('100%').alignItems(VerticalAlign.Top)

          Column({ space: SPACING.sm }) {
            this.sectionTitle('按节点')
            if (this.nodeRows().length === 0) {
              Text('暂无节点汇总').fontSize(FONT.sm).fontColor(COLORS.textFaint).width('100%')
            } else {
              ForEach(
                this.nodeRows(),
                (item: TrafficNodeTotal) => {
                  Column({ space: SPACING.xs }) {
                    Row({ space: SPACING.sm }) {
                      Text(this.nodeName(item.node))
                        .fontSize(FONT.base)
                        .fontColor(COLORS.textBody)
                        .layoutWeight(1)
                        .maxLines(1)
                        .textOverflow({ overflow: TextOverflow.Ellipsis })
                      Text(this.flowTotal(item.upload, item.download))
                        .fontSize(FONT.base)
                        .fontColor(COLORS.textBody)
                    }.width('100%')
                    Text(this.flowDetail(item.upload, item.download))
                      .fontSize(FONT.xs)
                      .fontColor(COLORS.textMuted)
                      .width('100%')
                    if (item.blockedUpload + item.blockedDownload > 0) {
                      Text(`拒绝尝试 ${this.flowDetail(item.blockedUpload, item.blockedDownload)}`)
                        .fontSize(FONT.xs)
                        .fontColor(COLORS.danger)
                        .width('100%')
                    }
                  }
                  .width('100%')
                  .padding(SPACING.md)
                  .borderRadius(RADIUS.md)
                  .backgroundColor(COLORS.card)
                  .border({ width: 1, color: COLORS.border })
                },
                (item: TrafficNodeTotal) =>
                  `${item.node}/${item.upload}/${item.download}/${item.blockedUpload}/${item.blockedDownload}`,
              )
            }
          }.width('100%')

          Column({ space: SPACING.sm }) {
            this.sectionTitle('按目标')
            if (this.targetRows().length === 0) {
              Text('暂无目标汇总').fontSize(FONT.sm).fontColor(COLORS.textFaint).width('100%')
            } else {
              ForEach(
                this.targetRows(),
                (item: TrafficTargetTotal) => {
                  Column({ space: SPACING.xs }) {
                    Row({ space: SPACING.sm }) {
                      Text(item.target)
                        .fontSize(FONT.base)
                        .fontColor(COLORS.textBody)
                        .layoutWeight(1)
                        .maxLines(1)
                        .textOverflow({ overflow: TextOverflow.Ellipsis })
                      StatusBadge({
                        text: hostSourceLabel(item.targetSource),
                        tone: this.sourceTone(item.targetSource),
                      })
                    }.width('100%')
                    Row({ space: SPACING.sm }) {
                      Text(this.flowDetail(item.upload, item.download))
                        .fontSize(FONT.xs)
                        .fontColor(COLORS.textMuted)
                        .layoutWeight(1)
                      if (item.blockedUpload + item.blockedDownload > 0) {
                        Text(`blocked ${formatBytes(item.blockedUpload + item.blockedDownload)}`)
                          .fontSize(FONT.xs)
                          .fontColor(COLORS.danger)
                      }
                    }.width('100%')
                  }
                  .width('100%')
                  .padding(SPACING.md)
                  .borderRadius(RADIUS.md)
                  .backgroundColor(COLORS.card)
                  .border({ width: 1, color: COLORS.border })
                },
                (item: TrafficTargetTotal) =>
                  `${item.target}/${item.targetSource}/${item.upload}/${item.download}/${item.blockedUpload}/${item.blockedDownload}`,
              )
            }
          }.width('100%')

          Column({ space: SPACING.sm }) {
            this.sectionTitle('按日历史')
            if (this.dailyRows().length === 0) {
              Text('暂无日汇总').fontSize(FONT.sm).fontColor(COLORS.textFaint).width('100%')
            } else {
              ForEach(
                this.dailyRows(),
                (item: TrafficDayTotal) => {
                  Row({ space: SPACING.sm }) {
                    Text(this.dayLabel(item.day))
                      .fontSize(FONT.sm)
                      .fontColor(COLORS.textBody)
                      .layoutWeight(1)
                    Text(this.flowTotal(item.upload, item.download))
                      .fontSize(FONT.sm)
                      .fontColor(COLORS.textBody)
                  }
                  .width('100%')
                  .padding(SPACING.md)
                  .borderRadius(RADIUS.md)
                  .backgroundColor(COLORS.card)
                  .border({ width: 1, color: COLORS.border })
                },
                (item: TrafficDayTotal) =>
                  `${item.day}/${item.upload}/${item.download}/${item.blockedUpload}/${item.blockedDownload}`,
              )
            }
          }.width('100%')

          Column({ space: SPACING.sm }) {
            this.sectionTitle('按小时（最近 48 小时）')
            if (this.hourlyRows().length === 0) {
              Text('暂无小时汇总').fontSize(FONT.sm).fontColor(COLORS.textFaint).width('100%')
            } else {
              ForEach(
                this.hourlyRows(),
                (item: TrafficHourTotal) => {
                  Row({ space: SPACING.sm }) {
                    Text(this.hourLabel(item.hourStart))
                      .fontSize(FONT.xs)
                      .fontColor(COLORS.textBody)
                      .layoutWeight(1)
                    Text(this.flowTotal(item.upload, item.download))
                      .fontSize(FONT.xs)
                      .fontColor(COLORS.textBody)
                  }
                  .width('100%')
                  .padding(SPACING.md)
                  .borderRadius(RADIUS.md)
                  .backgroundColor(COLORS.card)
                  .border({ width: 1, color: COLORS.border })
                },
                (item: TrafficHourTotal) =>
                  `${item.hourStart}/${item.upload}/${item.download}/${item.blockedUpload}/${item.blockedDownload}`,
              )
            }
          }.width('100%')
        }

        Text('数据来自本地 RDB 流量账本与内核游标采集；目标无可靠域名时保留 IP 并标明来源，不按应用统计。')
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
