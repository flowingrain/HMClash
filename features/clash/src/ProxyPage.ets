import type { SelectionGroup, SelectionOption, StrategyGroupView } from '@hmclash/clash-core';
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
  @State viewGroup: string = '';

  private listener: (snapshot: AppSnapshot) => void = (snapshot: AppSnapshot): void => {
    this.state = snapshot;
  };

  aboutToAppear(): void {
    this.viewGroup = this.state.activeGroup;
    appStore().subscribe(this.listener);
    void appStore().refreshGroups();
  }

  private currentGroupName(): string {
    return this.viewGroup.length > 0 ? this.viewGroup : this.state.activeGroup;
  }

  aboutToDisappear(): void {
    appStore().unsubscribe(this.listener);
  }

  private activeStrategyGroup(): StrategyGroupView | null {
    const name = this.currentGroupName();
    for (const group of this.state.strategyGroups) {
      if (group.name === name) return group;
    }
    for (const group of this.state.strategyGroups) {
      if (group.selectable) return group;
    }
    return this.state.strategyGroups.length > 0 ? this.state.strategyGroups[0] : null;
  }

  private activeNodeGroup(): SelectionGroup | null {
    const name = this.currentGroupName();
    for (const group of this.state.nodeGroups) {
      if (group.name === name) return group;
    }
    return null;
  }

  private activeStrategyMembers(): string[] {
    const group = this.activeStrategyGroup();
    return group === null ? [] : group.members.slice();
  }

  private autoGroupDetail(group: StrategyGroupView): string {
    if (group.type.toLowerCase() === 'load-balance') {
      return '负载均衡：按连接分配出口，不存在唯一当前节点';
    }
    if (!group.hasKernelState) {
      return group.effective.reason.length > 0 ? group.effective.reason : '未连接：连接后显示自动选择结果';
    }
    const current = group.current.length > 0 ? group.current : '未知';
    const delay = group.delay > 0 ? ` · ${group.delay} ms` : '';
    return `当前自动选择：${current}${delay}`;
  }

  private memberLine(name: string, group: StrategyGroupView): string {
    for (const state of group.memberStates) {
      if (state.name === name) {
        const delay = state.delay > 0 ? `${state.delay} ms` : '无延迟数据';
        return `${name} · ${state.alive ? '可用' : '不可用'} · ${delay}`;
      }
    }
    return `${name} · ${group.hasKernelState ? '无健康数据' : '等待连接确认'}`;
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
    const strategy = this.activeStrategyGroup();
    if (strategy !== null) {
      if (strategy.selectable) {
        const group = this.activeNodeGroup();
        if (group !== null) return `${group.name} · ${group.selected}`;
      }
      const current = strategy.current.length > 0 ? strategy.current : strategy.type;
      return `${strategy.name} · ${current}`;
    }
    const group = this.activeNodeGroup();
    if (group === null) return '';
    return `${group.name} · ${group.selected}`;
  }

  private summaryDelay(): string {
    const strategy = this.activeStrategyGroup();
    if (strategy !== null && !strategy.selectable) {
      if (strategy.type.toLowerCase() === 'load-balance') return '多出口';
      if (!strategy.hasKernelState) return '未连接';
      return strategy.delay > 0 ? `${strategy.delay} ms` : (strategy.alive ? '可用' : '不可用');
    }
    const option = this.selectedOption();
    if (option === null) return '';
    return this.delayLabel(option);
  }

  private summaryDelayTone(): string {
    const strategy = this.activeStrategyGroup();
    if (strategy !== null && !strategy.selectable && strategy.hasKernelState) {
      return strategy.alive ? 'success' : 'danger';
    }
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
    return `${this.currentGroupName()}/${option.name}/${this.activeSelected()}/${this.delayLabel(option)}`;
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

        if (this.state.strategyGroups.length === 0) {
          Column({ space: SPACING.sm }) {
            Text('暂无策略组').fontSize(FONT.lg).fontColor(COLORS.textSecondary)
            Text(this.state.nodeHint.length > 0 ? this.state.nodeHint : '当前配置没有策略组')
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
                .backgroundColor(COLORS.primary)
                .fontColor(COLORS.onPrimary)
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

          Text('策略组（全部类型）').fontSize(FONT.xs).fontColor(COLORS.textMuted).width('100%')
          List({ space: SPACING.sm }) {
            ForEach(
              this.state.strategyGroups,
              (group: StrategyGroupView) => {
                ListItem() {
                  Button(`${group.name} · ${group.type}${group.selectable ? '' : ' · 只读'}`)
                    .fontSize(FONT.sm)
                    .height(36)
                    .borderRadius(RADIUS.pill)
                    .backgroundColor(
                      group.name === this.currentGroupName() ? COLORS.primary : COLORS.card
                    )
                    .fontColor(
                      group.name === this.currentGroupName() ? COLORS.onPrimary : COLORS.primary
                    )
                    .border({
                      width: 1,
                      color: group.name === this.currentGroupName() ? COLORS.primary : COLORS.primaryOutline,
                    })
                    .enabled(!this.state.switching)
                    .onClick(() => {
                      this.query = '';
                      this.viewGroup = group.name;
                      if (group.selectable) {
                        appStore().setActiveGroup(group.name);
                      }
                    })
                }
              },
              (group: StrategyGroupView) => `${group.name}/${group.type}/${group.current}/${group.hasKernelState}`,
            )
          }
          .listDirection(Axis.Horizontal)
          .scrollBar(BarState.Off)
          .height(40)
          .width('100%')

          if (this.activeNodeGroup() === null && this.activeStrategyGroup() !== null) {
            Column({ space: SPACING.sm }) {
              Text(this.autoGroupDetail(this.activeStrategyGroup()!))
                .fontSize(FONT.sm)
                .fontColor(COLORS.textBody)
                .width('100%')
              if (this.activeStrategyGroup()!.effective.chain.length > 1) {
                Text(`嵌套链路：${this.activeStrategyGroup()!.effective.chain.join(' → ')} · 实际出口：${this.activeStrategyGroup()!.effective.outbound || '待连接确认'}`)
                  .fontSize(FONT.xs)
                  .fontColor(COLORS.textSecondary)
                  .width('100%')
              }
              ForEach(
                this.activeStrategyMembers(),
                (member: string) => {
                  Row({ space: SPACING.sm }) {
                    Text(this.memberLine(member, this.activeStrategyGroup()!))
                      .fontSize(FONT.xs)
                      .fontColor(COLORS.textSecondary)
                  }.width('100%')
                },
                (member: string) => `${this.currentGroupName()}/${member}`,
              )
              Text('自动策略组为只读观察，不能在此手动指定当前节点；测速仍可对可测成员发起。')
                .fontSize(FONT.xs)
                .fontColor(COLORS.textFaint)
                .width('100%')
            }
            .width('100%')
            .padding(SPACING.md)
            .borderRadius(RADIUS.md)
            .backgroundColor(COLORS.card)
            .border({ width: 1, color: COLORS.border })
          }

          if (this.activeNodeGroup() !== null && this.activeOptions().length > 8) {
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

          if (this.activeNodeGroup() !== null) {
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
          }

          Text('select 组可手动切换；url-test / fallback / load-balance 为只读观察，由内核自动选择或按连接分配；load-balance 不显示唯一当前节点。')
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
