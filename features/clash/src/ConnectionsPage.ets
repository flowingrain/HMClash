import type {
  KernelLogEntry,
  TrafficConnectionNote,
  TrafficConnectionRecord,
} from '@hmclash/clash-core';
import { connectionDurationMs } from '@hmclash/clash-core';
import {
  COLORS,
  FONT,
  RADIUS,
  SPACING,
  formatBytes,
  formatDuration,
  hostSourceLabel,
} from '@hmclash/shared';
import { appStore, type AppSnapshot } from './app-store';
import { StatusBadge } from './StatusBadge';

@Component
export struct ConnectionsPage {
  @State state: AppSnapshot = appStore().snapshot();
  @State filter: string = 'all';
  @State expandedIds: string[] = [];

  private listener: (snapshot: AppSnapshot) => void = (snapshot: AppSnapshot): void => {
    this.state = snapshot;
  };

  aboutToAppear(): void {
    appStore().subscribe(this.listener);
    if (!this.state.loadingConnections) {
      appStore().refreshConnections();
    }
  }

  aboutToDisappear(): void {
    appStore().unsubscribe(this.listener);
  }

  private effectivelyClosed(record: TrafficConnectionRecord): boolean {
    return record.closed || this.state.vpn.phase !== 'connected';
  }

  private activeCount(): number {
    let count = 0;
    for (const record of this.state.connectionRecords) {
      if (!this.effectivelyClosed(record)) count += 1;
    }
    return count;
  }

  private closedCount(): number {
    let count = 0;
    for (const record of this.state.connectionRecords) {
      if (this.effectivelyClosed(record)) count += 1;
    }
    return count;
  }

  private filteredRows(): TrafficConnectionRecord[] {
    if (this.filter === 'active') {
      const rows: TrafficConnectionRecord[] = [];
      for (const record of this.state.connectionRecords) {
        if (!this.effectivelyClosed(record)) rows.push(record);
      }
      return rows;
    }
    if (this.filter === 'closed') {
      const rows: TrafficConnectionRecord[] = [];
      for (const record of this.state.connectionRecords) {
        if (this.effectivelyClosed(record)) rows.push(record);
      }
      return rows;
    }
    return this.state.connectionRecords.slice();
  }

  private filterBackground(value: string): string {
    return this.filter === value ? COLORS.primary : COLORS.primarySoft;
  }

  private filterForeground(value: string): string {
    return this.filter === value ? COLORS.onPrimary : COLORS.primary;
  }

  private recordRule(record: TrafficConnectionRecord): string {
    if (record.rule.length === 0) return '未知规则';
    if (record.rulePayload.length === 0) return record.rule;
    return `${record.rule},${record.rulePayload}`;
  }

  private recordChain(record: TrafficConnectionRecord): string {
    if (record.chains.length === 0) return record.leaf.length > 0 ? record.leaf : '未知出站';
    return record.chains.join(' → ');
  }

  private durationLabel(record: TrafficConnectionRecord): string {
    const duration = connectionDurationMs(record, Date.now());
    if (duration === null) return record.closed ? '时长未知' : '时长计算中';
    return `时长 ${formatDuration(duration)}`;
  }

  private isBlocked(record: TrafficConnectionRecord): boolean {
    return record.action === 'reject' || record.blocked;
  }

  private actionLabel(record: TrafficConnectionRecord): string {
    if (this.isBlocked(record)) return '拒绝 / blocked';
    if (record.action === 'direct') return '直连';
    return record.leaf.length > 0 ? `代理 · ${record.leaf}` : '代理';
  }

  private actionTone(record: TrafficConnectionRecord): string {
    if (this.isBlocked(record)) return 'danger';
    if (record.action === 'direct') return 'success';
    return 'primary';
  }

  private sourceTone(source: string): string {
    if (source === 'ip') return 'neutral';
    if (source === 'sni') return 'primary';
    if (source === 'http_host') return 'success';
    return 'warning';
  }

  private recordKey(record: TrafficConnectionRecord): string {
    return `${record.sessionId}/${record.connectionId}/${record.closed}/${this.effectivelyClosed(record)}/${record.cursor}/${record.upload}/${record.download}`;
  }

  private connectionIdOf(record: TrafficConnectionRecord): string {
    return `${record.sessionId}/${record.connectionId}`;
  }

  private isExpanded(record: TrafficConnectionRecord): boolean {
    return this.expandedIds.includes(this.connectionIdOf(record));
  }

  private toggleExpanded(record: TrafficConnectionRecord): void {
    const key = this.connectionIdOf(record);
    const next: string[] = [];
    let found = false;
    for (const item of this.expandedIds) {
      if (item === key) {
        found = true;
      } else {
        next.push(item);
      }
    }
    if (!found) next.push(key);
    this.expandedIds = next;
  }

  private noteRows(record: TrafficConnectionRecord): TrafficConnectionNote[] {
    return record.notes.slice();
  }

  private noteTone(kind: string): string {
    if (kind === 'error' || kind === 'dial') return 'danger';
    if (kind === 'dns') return 'primary';
    if (kind === 'rule') return 'success';
    return 'neutral';
  }

  private logTone(level: string): string {
    if (level === 'ERROR') return 'danger';
    if (level === 'WARN') return 'warning';
    if (level === 'DEBUG') return 'neutral';
    return 'primary';
  }

  private logRows(): KernelLogEntry[] {
    return this.state.kernelLogs.slice().reverse().slice(0, 50);
  }

  private emptyText(): string {
    if (this.state.connectionRecords.length > 0) return '当前筛选下没有连接记录';
    return '暂无连接记录';
  }

  build() {
    Column({ space: SPACING.md }) {
      Row({ space: SPACING.sm }) {
        Button('全部')
          .fontSize(FONT.sm)
          .height(36)
          .borderRadius(RADIUS.pill)
          .layoutWeight(1)
          .backgroundColor(this.filterBackground('all'))
          .fontColor(this.filterForeground('all'))
          .onClick(() => {
            this.filter = 'all';
          })
        Button('活动')
          .fontSize(FONT.sm)
          .height(36)
          .borderRadius(RADIUS.pill)
          .layoutWeight(1)
          .backgroundColor(this.filterBackground('active'))
          .fontColor(this.filterForeground('active'))
          .onClick(() => {
            this.filter = 'active';
          })
        Button('已关闭')
          .fontSize(FONT.sm)
          .height(36)
          .borderRadius(RADIUS.pill)
          .layoutWeight(1)
          .backgroundColor(this.filterBackground('closed'))
          .fontColor(this.filterForeground('closed'))
          .onClick(() => {
            this.filter = 'closed';
          })
        Button(this.state.loadingConnections ? '刷新中…' : '刷新')
          .fontSize(FONT.sm)
          .height(36)
          .borderRadius(RADIUS.pill)
          .backgroundColor(COLORS.successSoft)
          .fontColor(COLORS.success)
          .enabled(!this.state.loadingConnections)
          .onClick(() => {
            appStore().refreshConnections();
          })
      }.width('100%')

      if (this.state.connectionsError.length > 0) {
        Text(this.state.connectionsError)
          .fontSize(FONT.sm)
          .fontColor(COLORS.danger)
          .width('100%')
          .padding(SPACING.md)
          .borderRadius(RADIUS.md)
          .backgroundColor(COLORS.dangerSoft)
      }

      Row({ space: SPACING.sm }) {
        StatusBadge({ text: `活动 ${this.activeCount()}`, tone: 'success' })
        StatusBadge({ text: `最近关闭 ${this.closedCount()}`, tone: 'neutral' })
        Blank()
        if (this.state.vpn.phase !== 'connected') {
          Text('未连接，展示账本历史').fontSize(FONT.xs).fontColor(COLORS.textFaint)
        }
      }.width('100%')

      if (!this.state.connectionsLoaded && !this.state.loadingConnections) {
        Column({ space: SPACING.xs }) {
          Text('尚未读取连接记录').fontSize(FONT.base).fontColor(COLORS.textSecondary)
          Text('点击上方「刷新」读取。').fontSize(FONT.sm).fontColor(COLORS.textFaint)
        }
        .width('100%')
        .padding(SPACING.xl)
        .borderRadius(RADIUS.lg)
        .backgroundColor(COLORS.card)
        .border({ width: 1, color: COLORS.border })
      } else if (this.filteredRows().length === 0) {
        Text(this.emptyText())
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
            this.filteredRows(),
            (record: TrafficConnectionRecord) => {
              ListItem() {
                Column({ space: SPACING.xs }) {
                  Row({ space: SPACING.sm }) {
                    Text(record.authority.length > 0 ? record.authority : '未知目标')
                      .fontSize(FONT.base)
                      .fontWeight(FontWeight.Medium)
                      .fontColor(COLORS.textPrimary)
                      .layoutWeight(1)
                      .maxLines(1)
                      .textOverflow({ overflow: TextOverflow.Ellipsis })
                    StatusBadge({
                      text: this.effectivelyClosed(record) ? '已关闭' : '活动',
                      tone: this.effectivelyClosed(record) ? 'neutral' : 'success',
                    })
                  }.width('100%')
                  Row({ space: SPACING.sm }) {
                    StatusBadge({ text: this.actionLabel(record), tone: this.actionTone(record) })
                    StatusBadge({
                      text: hostSourceLabel(record.hostSource),
                      tone: this.sourceTone(record.hostSource),
                    })
                    Text(record.network.length > 0 ? record.network : '未知网络')
                      .fontSize(FONT.xs)
                      .fontColor(COLORS.textMuted)
                    StatusBadge({
                      text: this.durationLabel(record),
                      tone: 'neutral',
                    })
                  }.width('100%')
                  Text(
                    this.isBlocked(record)
                      ? `拒绝尝试：上传 ${formatBytes(record.upload)} / 下载 ${formatBytes(record.download)}`
                      : `上传 ${formatBytes(record.upload)} / 下载 ${formatBytes(record.download)}`
                  )
                    .fontSize(FONT.sm)
                    .fontColor(this.isBlocked(record) ? COLORS.danger : COLORS.textBody)
                    .width('100%')
                  Text(`规则：${this.recordRule(record)}`)
                    .fontSize(FONT.xs)
                    .fontColor(COLORS.textSecondary)
                    .width('100%')
                    .maxLines(1)
                    .textOverflow({ overflow: TextOverflow.Ellipsis })
                  Text(`出站：${this.recordChain(record)}`)
                    .fontSize(FONT.xs)
                    .fontColor(COLORS.textSecondary)
                    .width('100%')
                    .maxLines(1)
                    .textOverflow({ overflow: TextOverflow.Ellipsis })
                  if (record.notes.length > 0) {
                    Row() {
                      Text(this.isExpanded(record) ? '收起备注' : `展开备注（${record.notes.length}）`)
                        .fontSize(FONT.xs)
                        .fontColor(COLORS.primary)
                    }
                    .width('100%')
                    .onClick(() => {
                      this.toggleExpanded(record);
                    })
                    if (this.isExpanded(record)) {
                      Column({ space: SPACING.xs }) {
                        ForEach(
                          this.noteRows(record),
                          (note: TrafficConnectionNote) => {
                            Row({ space: SPACING.sm }) {
                              StatusBadge({ text: note.kind, tone: this.noteTone(note.kind) })
                              Text(note.text)
                                .fontSize(FONT.xs)
                                .fontColor(COLORS.textSecondary)
                                .layoutWeight(1)
                                .maxLines(3)
                                .textOverflow({ overflow: TextOverflow.Ellipsis })
                            }
                            .width('100%')
                          },
                          (note: TrafficConnectionNote) => `${note.time}/${note.kind}/${note.text}`,
                        )
                      }
                      .width('100%')
                      .padding(SPACING.sm)
                      .borderRadius(RADIUS.sm)
                      .backgroundColor(COLORS.surface)
                    }
                  }
                }
                .width('100%')
                .padding(SPACING.md)
                .borderRadius(RADIUS.md)
                .backgroundColor(COLORS.card)
                .border({ width: 1, color: COLORS.border })
              }
            },
            (record: TrafficConnectionRecord) => this.recordKey(record),
          )
        }
        .width('100%')
        .layoutWeight(1)
        .scrollBar(BarState.Auto)
      }

      Column({ space: SPACING.sm }) {
        Row() {
          Text('内核日志').fontSize(FONT.base).fontWeight(FontWeight.Bold).fontColor(COLORS.textPrimary)
          Blank()
          Text(`最近 ${this.logRows().length} 条`).fontSize(FONT.xs).fontColor(COLORS.textFaint)
        }.width('100%')
        if (this.logRows().length === 0) {
          Text('连接 VPN 后，内核日志会显示在这里。')
            .fontSize(FONT.xs)
            .fontColor(COLORS.textFaint)
            .width('100%')
        } else {
          List({ space: SPACING.xs }) {
            ForEach(
              this.logRows(),
              (entry: KernelLogEntry) => {
                ListItem() {
                  Column({ space: 2 }) {
                    Row({ space: SPACING.sm }) {
                      StatusBadge({ text: entry.level, tone: this.logTone(entry.level) })
                      Text(entry.target)
                        .fontSize(FONT.xs)
                        .fontColor(COLORS.textFaint)
                        .layoutWeight(1)
                        .maxLines(1)
                        .textOverflow({ overflow: TextOverflow.Ellipsis })
                    }.width('100%')
                    Text(entry.message)
                      .fontSize(FONT.xs)
                      .fontColor(COLORS.textSecondary)
                      .width('100%')
                      .maxLines(2)
                      .textOverflow({ overflow: TextOverflow.Ellipsis })
                  }
                  .width('100%')
                  .padding(SPACING.sm)
                  .borderRadius(RADIUS.sm)
                  .backgroundColor(COLORS.surface)
                }
              },
              (entry: KernelLogEntry) => `${entry.seq}/${entry.at}/${entry.level}/${entry.message}`,
            )
          }
          .width('100%')
          .height(180)
          .scrollBar(BarState.Auto)
        }
      }
      .width('100%')
      .padding(SPACING.md)
      .borderRadius(RADIUS.md)
      .backgroundColor(COLORS.card)
      .border({ width: 1, color: COLORS.border })

      Text('数据来自内核游标采集与本地流量账本；不含应用归属。')
        .fontSize(FONT.xs)
        .fontColor(COLORS.textFaint)
        .width('100%')
    }
    .width('100%')
    .height('100%')
    .padding(SPACING.lg)
    .backgroundColor(COLORS.background)
  }
}
