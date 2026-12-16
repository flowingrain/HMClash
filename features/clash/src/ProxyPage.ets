import type { SelectionGroup, SelectionOption } from '@hmclash/clash-core';
import {
  COLORS,
  FONT,
  RADIUS,
  SPACING,
  formatOptionDelay,
} from '@hmclash/shared';
import type { DelayOutcome } from '@hmclash/shared';
import { appStore, type AppSnapshot } from './app-store';
import { StatusBadge } from './StatusBadge';

@Component
export struct ProxyPage {
  @State state: AppSnapshot = appStore().snapshot();
  @State query: string = '';

  private listener: (snapshot: AppSnapshot) => void = (snapshot: AppSnapshot): void => {
    this.state = snapshot;
  };

  aboutToAppear(): void {
    appStore().subscribe(this.listener);
  }

  aboutToDisappear(): void {
    appStore().unsubscribe(this.listener);
  }

  private activeNodeGroup(): SelectionGroup | null {
    for (const group of this.state.nodeGroups) {
      if (group.name === this.state.activeGroup) return group;
    }
    return null;
  }

  private activeOptions(): SelectionOption[] {
    const group = this.activeNodeGroup();
    return group === null ? [] : group.options.slice();
  }

  private filteredOptions(): SelectionOption[] {
    const all = this.activeOptions();
    const keyword = this.query.trim().toLowerCase();
    if (keyword.length === 0) return all;
    const filtered: SelectionOption[] = [];
    for (const option of all) {
      if (
        option.name.toLowerCase().indexOf(keyword) >= 0 ||
        option.detail.toLowerCase().indexOf(keyword) >= 0
      ) {
        filtered.push(option);
      }
    }
    return filtered;
  }

  private activeSelected(): string {
    const group = this.activeNodeGroup();
    return group === null ? '' : group.selected;
  }

  private selectedOption(): SelectionOption | null {
    const selected = this.activeSelected();
    for (const option of this.activeOptions()) {
      if (option.name === selected) return option;
    }
    return null;
  }

  private outcomeOf(name: string): DelayOutcome | undefined {
    return this.state.delayOutcomes[name];
  }

  private delayLabel(option: SelectionOption): string {
    return formatOptionDelay(option.testable, this.state.testingDelays, this.outcomeOf(option.name));
  }

  private delayTone(option: SelectionOption): string {
    if (!option.testable) return 'neutral';
    if (this.state.testingDelays) return 'primary';
    const outcome = this.outcomeOf(option.name);
    if (outcome === undefined) return 'neutral';
    if (outcome.state === 'success') return 'success';
    if (outcome.state === 'timeout') return 'warning';
    return 'danger';
  }

  private delayMessage(option: SelectionOption): string {
    const outcome = this.outcomeOf(option.name);
    if (outcome === undefined || outcome.state !== 'failed') return '';
    return outcome.message ?? '';
  }

  private summaryTitle(): string {
    const group = this.activeNodeGroup();
    if (group === null) return '';
    return `${group.name} · ${group.selected}`;
  }

  private summaryDelay(): string {
    const option = this.selectedOption();
    if (option === null) return '';
    return this.delayLabel(option);
  }

  private summaryDelayTone(): string {
    const option = this.selectedOption();
    if (option === null) return 'neutral';
    return this.delayTone(option);
  }

  private switchColor(): string {
    if (this.state.switchState === 'success') return COLORS.success;
    if (this.state.switchState === 'failed') return COLORS.danger;
    if (this.state.switchState === 'switching') return COLORS.warning;
    return COLORS.textSecondary;
  }

  private groupOptionKey(group: SelectionGroup): string {
    return `${group.name}/${group.selected}`;
  }

  private nodeOptionKey(option: SelectionOption): string {
    return `${this.state.activeGroup}/${option.name}/${this.activeSelected()}/${this.delayLabel(option)}`;
  }

  build() {
    Scroll() {
      Column({ space: SPACING.md }) {
        if (this.state.message.length > 0) {
          Text(this.state.message)
            .fontSize(FONT.sm)
            .fontColor(this.state.messageIsError ? COLORS.danger : COLORS.warning)
            .width('100%')
            .padding(SPACING.md)
            .borderRadius(RADIUS.md)
            .backgroundColor(this.state.messageIsError ? COLORS.dangerSoft : COLORS.warningSoft)
        }

        if (this.state.nodeGroups.length === 0) {
          Column({ space: SPACING.sm }) {
            Text('暂无可选策略组').fontSize(FONT.lg).fontColor(COLORS.textSecondary)
            Text(this.state.nodeHint.length > 0 ? this.state.nodeHint : '当前配置没有 select 策略组')
              .fontSize(FONT.sm)
              .fontColor(COLORS.textFaint)
          }
          .width('100%')
          .padding(SPACING.xl)
          .borderRadius(RADIUS.lg)
          .backgroundColor(COLORS.card)
          .border({ width: 1, color: COLORS.border })
        } else {
          // 当前节点摘要卡
          Column({ space: SPACING.sm }) {
            Row({ space: SPACING.sm }) {
              Column({ space: SPACING.xs }) {
                Text('当前节点').fontSize(FONT.xs).fontColor(COLORS.textMuted)
                Text(this.summaryTitle())
                  .fontSize(FONT.xl)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(COLORS.textPrimary)
                  .maxLines(1)
                  .textOverflow({ overflow: TextOverflow.Ellipsis })
                if (this.summaryDelay().length > 0) {
                  StatusBadge({ text: this.summaryDelay(), tone: this.summaryDelayTone() })
                }
              }.alignItems(HorizontalAlign.Start).layoutWeight(1)
              Button(this.state.testingDelays ? '测速中…' : '测速')
                .fontSize(FONT.md)
                .height(40)
                .width(88)
                .borderRadius(RADIUS.pill)
                .backgroundColor(COLORS.primarySoft)
                .fontColor(COLORS.primary)
                .enabled(!this.state.testingDelays && !appStore().controlsBusy())
                .onClick(() => {
                  appStore().testNodeDelays();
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

          Text('策略组').fontSize(FONT.xs).fontColor(COLORS.textMuted).width('100%')
          List({ space: SPACING.sm }) {
            ForEach(
              this.state.nodeGroups,
              (group: SelectionGroup) => {
                ListItem() {
                  Button(`${group.name} · ${group.selected}`)
                    .fontSize(FONT.sm)
                    .height(36)
                    .borderRadius(RADIUS.pill)
                    .backgroundColor(
                      group.name === this.state.activeGroup ? COLORS.primary : COLORS.primarySoft
                    )
                    .fontColor(
                      group.name === this.state.activeGroup ? COLORS.onPrimary : COLORS.primary
                    )
                    .enabled(!this.state.switching)
                    .onClick(() => {
                      this.query = '';
                      appStore().setActiveGroup(group.name);
                    })
                }
              },
              (group: SelectionGroup) => this.groupOptionKey(group),
            )
          }
          .listDirection(Axis.Horizontal)
          .scrollBar(BarState.Off)
          .height(40)
          .width('100%')

          if (this.activeOptions().length > 8) {
            TextInput({ placeholder: '搜索节点名称或详情', text: this.query })
              .width('100%')
              .height(44)
              .fontSize(FONT.base)
              .borderRadius(RADIUS.sm)
              .backgroundColor(COLORS.card)
              .onChange((value: string) => {
                this.query = value;
              })
          }

          if (this.filteredOptions().length === 0) {
            Text('没有匹配的节点')
              .fontSize(FONT.sm)
              .fontColor(COLORS.textFaint)
              .width('100%')
              .padding(SPACING.lg)
          } else {
            Column({ space: SPACING.sm }) {
              ForEach(
                this.filteredOptions(),
                (option: SelectionOption) => {
                  Column({ space: SPACING.xs }) {
                    Row({ space: SPACING.sm }) {
                      Column({ space: 2 }) {
                        Text(option.name)
                          .fontSize(FONT.lg)
                          .fontColor(COLORS.textBody)
                          .maxLines(1)
                          .textOverflow({ overflow: TextOverflow.Ellipsis })
                        Text(option.detail)
                          .fontSize(FONT.xs)
                          .fontColor(COLORS.textMuted)
                          .maxLines(1)
                          .textOverflow({ overflow: TextOverflow.Ellipsis })
                      }.alignItems(HorizontalAlign.Start).layoutWeight(1)
                      Column({ space: SPACING.xs }) {
                        StatusBadge({ text: this.delayLabel(option), tone: this.delayTone(option) })
                        if (option.name === this.activeSelected()) {
                          StatusBadge({ text: '当前', tone: 'primary' })
                        }
                      }.alignItems(HorizontalAlign.End)
                    }.width('100%')
                    if (this.delayMessage(option).length > 0) {
                      Text(this.delayMessage(option))
                        .fontSize(FONT.xs)
                        .fontColor(COLORS.danger)
                        .width('100%')
                        .maxLines(2)
                    }
                  }
                  .width('100%')
                  .padding(SPACING.md)
                  .borderRadius(RADIUS.md)
                  .backgroundColor(
                    option.name === this.activeSelected() ? COLORS.primarySoft : COLORS.card
                  )
                  .border({
                    width: 1,
                    color: option.name === this.activeSelected() ? COLORS.primary : COLORS.border,
                  })
                  .onClick(() => {
                    appStore().chooseNode(this.state.activeGroup, option.name);
                  })
                },
                (option: SelectionOption) => this.nodeOptionKey(option),
              )
            }
            .width('100%')
          }

          Text('仅支持配置中直接声明的 select 策略组（type: select）；自动组与 provider 成员不在此列。')
            .fontSize(FONT.xs)
            .fontColor(COLORS.textFaint)
            .width('100%')
        }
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
