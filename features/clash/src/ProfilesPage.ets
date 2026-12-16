import type { ClashProfile } from '@hmclash/clash-core';
import {
  COLORS,
  FONT,
  RADIUS,
  SPACING,
  formatTimestamp,
} from '@hmclash/shared';
import { appStore, type AppSnapshot } from './app-store';
import { StatusBadge } from './StatusBadge';

@Component
export struct ProfilesPage {
  @State state: AppSnapshot = appStore().snapshot();
  @State importOpen: boolean = false;
  @State importName: string = '';
  @State importContent: string = '';
  @State importUrl: string = '';
  @State pendingDeleteId: string = '';

  private listener: (snapshot: AppSnapshot) => void = (snapshot: AppSnapshot): void => {
    this.state = snapshot;
  };

  aboutToAppear(): void {
    appStore().subscribe(this.listener);
  }

  aboutToDisappear(): void {
    appStore().unsubscribe(this.listener);
  }

  private hasUrl(profile: ClashProfile): boolean {
    return profile.url !== undefined && profile.url.length > 0;
  }

  private profileTime(profile: ClashProfile): string {
    if (this.hasUrl(profile)) {
      return `更新 ${formatTimestamp(profile.updatedAt ?? profile.createdAt)} · 订阅`;
    }
    return `${formatTimestamp(profile.createdAt)} · 手动导入`;
  }

  private async submitImport(): Promise<void> {
    if (this.importContent.trim().length === 0) {
      appStore().showError('请先粘贴订阅内容或 YAML 配置');
      return;
    }
    const name = this.importName.trim().length > 0 ? this.importName.trim() : '未命名配置';
    const ok = await appStore().importText(name, this.importContent);
    if (ok) {
      this.importOpen = false;
      this.importName = '';
      this.importContent = '';
      this.importUrl = '';
    }
  }

  private async submitUrlImport(): Promise<void> {
    if (this.importUrl.trim().length === 0) {
      appStore().showError('请先填写订阅链接');
      return;
    }
    const name = this.importName.trim().length > 0 ? this.importName.trim() : '订阅配置';
    const ok = await appStore().importUrl(name, this.importUrl);
    if (ok) {
      this.importOpen = false;
      this.importName = '';
      this.importContent = '';
      this.importUrl = '';
    }
  }

  private async confirmRemove(profile: ClashProfile): Promise<void> {
    this.pendingDeleteId = '';
    await appStore().removeProfile(profile.id);
  }

  private profileKey(profile: ClashProfile): string {
    return `${profile.id}/${profile.name}/${profile.updatedAt ?? 0}/${this.state.refreshingId === profile.id}/${this.state.refreshErrors[profile.id] ?? ''}/${this.state.activeId === profile.id}/${this.pendingDeleteId === profile.id}`;
  }

  private cardBorder(profile: ClashProfile): string {
    return profile.id === this.state.activeId ? COLORS.primary : COLORS.border;
  }

  build() {
    Scroll() {
      Column({ space: SPACING.md }) {
        Button(this.importOpen ? '收起导入表单' : '导入配置')
          .width('100%')
          .height(46)
          .borderRadius(RADIUS.md)
          .backgroundColor(this.importOpen ? COLORS.primarySoft : COLORS.primary)
          .fontColor(this.importOpen ? COLORS.primary : COLORS.onPrimary)
          .enabled(!this.state.switching)
          .onClick(() => {
            this.importOpen = !this.importOpen;
          })

        if (this.state.message.length > 0) {
          Text(this.state.message)
            .fontSize(FONT.sm)
            .fontColor(this.state.messageIsError ? COLORS.danger : COLORS.warning)
            .width('100%')
            .padding(SPACING.md)
            .borderRadius(RADIUS.md)
            .backgroundColor(this.state.messageIsError ? COLORS.dangerSoft : COLORS.warningSoft)
        }

        if (this.importOpen) {
          Column({ space: SPACING.sm }) {
            Text('从订阅链接导入')
              .fontSize(FONT.base)
              .fontWeight(FontWeight.Medium)
              .fontColor(COLORS.textPrimary)
              .width('100%')
            Text('配置名称（可选）').fontSize(FONT.xs).fontColor(COLORS.textMuted).width('100%')
            TextInput({ placeholder: '配置名称', text: this.importName })
              .width('100%')
              .height(44)
              .fontSize(FONT.base)
              .borderRadius(RADIUS.sm)
              .backgroundColor(COLORS.surface)
              .onChange((value: string) => {
                this.importName = value;
              })
            Text('订阅链接').fontSize(FONT.xs).fontColor(COLORS.textMuted).width('100%')
            TextInput({ placeholder: 'http(s)://...', text: this.importUrl })
              .width('100%')
              .height(44)
              .fontSize(FONT.base)
              .borderRadius(RADIUS.sm)
              .backgroundColor(COLORS.surface)
              .onChange((value: string) => {
                this.importUrl = value;
              })
            Button('从链接导入')
              .width('100%')
              .height(44)
              .borderRadius(RADIUS.sm)
              .backgroundColor(COLORS.primary)
              .fontColor(COLORS.onPrimary)
              .enabled(this.state.refreshingId.length === 0)
              .onClick(() => {
                this.submitUrlImport();
              })
            Text('或粘贴 Clash YAML / base64 / 分享链接')
              .fontSize(FONT.xs)
              .fontColor(COLORS.textMuted)
              .width('100%')
              .margin({ top: SPACING.sm })
            TextArea({ placeholder: '粘贴配置内容或单节点分享链接', text: this.importContent })
              .width('100%')
              .height(110)
              .fontSize(FONT.base)
              .borderRadius(RADIUS.sm)
              .backgroundColor(COLORS.surface)
              .onChange((value: string) => {
                this.importContent = value;
              })
            Button('保存并解析')
              .width('100%')
              .height(44)
              .borderRadius(RADIUS.sm)
              .backgroundColor(COLORS.primary)
              .fontColor(COLORS.onPrimary)
              .enabled(this.state.refreshingId.length === 0)
              .onClick(() => {
                this.submitImport();
              })
          }
          .width('100%')
          .padding(SPACING.lg)
          .borderRadius(RADIUS.lg)
          .backgroundColor(COLORS.card)
          .border({ width: 1, color: COLORS.border })
        }

        if (this.state.profiles.length === 0) {
          Column({ space: SPACING.sm }) {
            Text('还没有配置').fontSize(FONT.lg).fontColor(COLORS.textSecondary)
            Text('点击上方「导入配置」填写订阅链接，或粘贴 YAML / 分享链接')
              .fontSize(FONT.sm)
              .fontColor(COLORS.textFaint)
              .width('100%')
              .textAlign(TextAlign.Center)
          }
          .width('100%')
          .padding(SPACING.xxl)
          .borderRadius(RADIUS.lg)
          .backgroundColor(COLORS.card)
          .border({ width: 1, color: COLORS.border })
        } else {
          Column({ space: SPACING.sm }) {
            ForEach(
              this.state.profiles,
              (profile: ClashProfile) => {
                Column({ space: SPACING.sm }) {
                  Row({ space: SPACING.sm }) {
                    Text(profile.name)
                      .fontSize(FONT.lg)
                      .fontWeight(FontWeight.Medium)
                      .fontColor(COLORS.textPrimary)
                      .layoutWeight(1)
                      .maxLines(1)
                      .textOverflow({ overflow: TextOverflow.Ellipsis })
                    if (profile.id === this.state.activeId) {
                      StatusBadge({ text: '使用中', tone: 'success' })
                    }
                  }.width('100%')
                  Text(this.profileTime(profile))
                    .fontSize(FONT.xs)
                    .fontColor(COLORS.textMuted)
                    .width('100%')
                  if (!this.hasUrl(profile)) {
                    Row({ space: SPACING.sm }) {
                      StatusBadge({ text: '需重新导入', tone: 'warning' })
                      Text('未保存订阅链接，重新导入后可刷新')
                        .fontSize(FONT.xs)
                        .fontColor(COLORS.textFaint)
                        .layoutWeight(1)
                    }.width('100%')
                  }
                  if (this.state.refreshErrors[profile.id] !== undefined) {
                    Row({ space: SPACING.sm }) {
                      StatusBadge({ text: '刷新失败', tone: 'danger' })
                      Text(this.state.refreshErrors[profile.id])
                        .fontSize(FONT.xs)
                        .fontColor(COLORS.danger)
                        .layoutWeight(1)
                        .maxLines(2)
                    }.width('100%')
                  }
                  if (this.pendingDeleteId === profile.id) {
                    Row({ space: SPACING.sm }) {
                      Text('确认删除该配置？')
                        .fontSize(FONT.sm)
                        .fontColor(COLORS.danger)
                        .layoutWeight(1)
                      Button('确认删除')
                        .fontSize(FONT.sm)
                        .height(34)
                        .borderRadius(RADIUS.sm)
                        .backgroundColor(COLORS.danger)
                        .fontColor(COLORS.onPrimary)
                        .onClick(() => {
                          this.confirmRemove(profile);
                        })
                      Button('取消')
                        .fontSize(FONT.sm)
                        .height(34)
                        .borderRadius(RADIUS.sm)
                        .backgroundColor(COLORS.neutralSoft)
                        .fontColor(COLORS.textSecondary)
                        .onClick(() => {
                          this.pendingDeleteId = '';
                        })
                    }.width('100%')
                  } else {
                    Row({ space: SPACING.sm }) {
                      if (this.hasUrl(profile)) {
                        Button(this.state.refreshingId === profile.id ? '刷新中…' : '刷新')
                          .fontSize(FONT.sm)
                          .height(34)
                          .borderRadius(RADIUS.sm)
                          .backgroundColor(COLORS.successSoft)
                          .fontColor(COLORS.success)
                          .enabled(this.state.refreshingId.length === 0 && !this.state.switching)
                          .onClick(() => {
                            appStore().refreshProfile(profile.id);
                          })
                      }
                      if (profile.id !== this.state.activeId) {
                        Button('使用')
                          .fontSize(FONT.sm)
                          .height(34)
                          .borderRadius(RADIUS.sm)
                          .backgroundColor(COLORS.primarySoft)
                          .fontColor(COLORS.primary)
                          .enabled(!this.state.switching)
                          .onClick(() => {
                            appStore().selectProfile(profile.id);
                          })
                      }
                      Blank()
                      Button('删除')
                        .fontSize(FONT.sm)
                        .height(34)
                        .borderRadius(RADIUS.sm)
                        .backgroundColor(COLORS.dangerSoft)
                        .fontColor(COLORS.danger)
                        .enabled(!this.state.switching)
                        .onClick(() => {
                          this.pendingDeleteId = profile.id;
                        })
                    }.width('100%')
                  }
                }
                .width('100%')
                .padding(SPACING.lg)
                .borderRadius(RADIUS.md)
                .backgroundColor(COLORS.card)
                .border({ width: 1, color: this.cardBorder(profile) })
              },
              (profile: ClashProfile) => this.profileKey(profile),
            )
          }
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
