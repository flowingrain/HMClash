import type { ClashRule } from '@hmclash/clash-core';
import { COLORS, FONT, RADIUS, SPACING } from '@hmclash/shared';
import { appStore, type AppSnapshot } from './app-store';
import { StatusBadge } from './StatusBadge';

@Component
export struct RulesPage {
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

  private ruleType(rule: ClashRule): string {
    return rule.type.length > 0 ? rule.type : '未知';
  }

  private policyLabel(rule: ClashRule): string {
    return rule.policy.length > 0 ? rule.policy : '未指定策略';
  }

  private filteredRules(): ClashRule[] {
    const keyword = this.query.trim().toLowerCase();
    if (keyword.length === 0) return this.state.rules;
    const filtered: ClashRule[] = [];
    for (const rule of this.state.rules) {
      if (
        rule.raw.toLowerCase().indexOf(keyword) >= 0 ||
        rule.type.toLowerCase().indexOf(keyword) >= 0 ||
        rule.policy.toLowerCase().indexOf(keyword) >= 0
      ) {
        filtered.push(rule);
      }
    }
    return filtered;
  }

  private emptyText(): string {
    if (this.state.activeId === null) return '请先在配置页选择一份配置';
    if (this.state.rules.length === 0) return '当前配置没有解析出规则';
    return '没有匹配当前搜索的规则';
  }

  build() {
    Column({ space: SPACING.md }) {
      Row({ space: SPACING.sm }) {
        StatusBadge({ text: `${this.state.rules.length} 条规则`, tone: 'neutral' })
        Blank()
      }.width('100%')

      TextInput({ placeholder: '搜索规则原文 / 类型 / 策略', text: this.query })
        .width('100%')
        .height(44)
        .fontSize(FONT.base)
        .borderRadius(RADIUS.sm)
        .backgroundColor(COLORS.card)
        .onChange((value: string) => {
          this.query = value;
        })

      if (this.filteredRules().length === 0) {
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
            this.filteredRules(),
            (rule: ClashRule) => {
              ListItem() {
                Column({ space: SPACING.xs }) {
                  Text(rule.raw)
                    .fontSize(FONT.sm)
                    .fontColor(COLORS.textBody)
                    .width('100%')
                    .maxLines(2)
                    .textOverflow({ overflow: TextOverflow.Ellipsis })
                  Row({ space: SPACING.sm }) {
                    StatusBadge({ text: this.ruleType(rule), tone: 'primary' })
                    Text(`策略 ${this.policyLabel(rule)}`)
                      .fontSize(FONT.xs)
                      .fontColor(COLORS.textMuted)
                      .layoutWeight(1)
                  }.width('100%')
                }
                .width('100%')
                .padding(SPACING.md)
                .borderRadius(RADIUS.md)
                .backgroundColor(COLORS.card)
                .border({ width: 1, color: COLORS.border })
              }
            },
            (rule: ClashRule) => rule.raw,
          )
        }
        .width('100%')
        .layoutWeight(1)
        .scrollBar(BarState.Auto)
      }

      Text('当前激活配置的只读规则列表；不支持编辑、规则集与 rule-provider 管理。')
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
