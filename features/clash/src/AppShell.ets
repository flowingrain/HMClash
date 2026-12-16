import {
  COLORS,
  CONTENT_MAX_WIDTH_VP,
  FONT,
  NAV,
  RADIUS,
  SPACING,
  isPrimaryNav,
  navEntriesByIds,
  navEntryLabel,
  primaryNavEntries,
  shouldUsePersistentSidebar,
} from '@hmclash/shared';
import type { NavEntry, NavPageId } from '@hmclash/shared';
import { appStore, type AppSnapshot } from './app-store';
import { ConnectionsPage } from './ConnectionsPage';
import { HomePage } from './HomePage';
import { LogsPage } from './LogsPage';
import { ProfilesPage } from './ProfilesPage';
import { ProxyPage } from './ProxyPage';
import { RulesPage } from './RulesPage';
import { SettingsPage } from './SettingsPage';
import { TrafficPage } from './TrafficPage';

@Component
export struct AppShell {
  @State state: AppSnapshot = appStore().snapshot();
  @State widthVp: number = 360;

  private listener: (snapshot: AppSnapshot) => void = (snapshot: AppSnapshot): void => {
    this.state = snapshot;
  };

  aboutToAppear(): void {
    appStore().subscribe(this.listener);
    void appStore().start();
  }

  aboutToDisappear(): void {
    appStore().unsubscribe(this.listener);
  }

  private persistentSidebar(): boolean {
    return shouldUsePersistentSidebar(this.widthVp);
  }

  private go(page: NavPageId): void {
    appStore().setCurrentPage(page);
  }

  private backToHome(): void {
    appStore().setCurrentPage('home');
  }

  private allSidebarEntries(): NavEntry[] {
    const ids: NavPageId[] = ['home', 'proxies', 'profiles', 'settings', 'connections', 'traffic', 'rules', 'logs'];
    return navEntriesByIds(ids);
  }

  @Builder
  navRow(entry: NavEntry) {
    Row({ space: NAV.glyphGap }) {
      Text(entry.glyph)
        .fontSize(NAV.glyphSize)
        .fontColor(entry.id === this.state.currentPage ? COLORS.primary : COLORS.textSecondary)
        .width(NAV.glyphSize)
        .textAlign(TextAlign.Center)
      Text(entry.label)
        .fontSize(FONT.lg)
        .fontWeight(entry.id === this.state.currentPage ? FontWeight.Medium : FontWeight.Normal)
        .fontColor(entry.id === this.state.currentPage ? COLORS.primary : COLORS.textBody)
    }
    .width('100%')
    .height(NAV.rowHeight)
    .padding({ left: SPACING.lg, right: SPACING.lg })
    .borderRadius(RADIUS.sm)
    .backgroundColor(entry.id === this.state.currentPage ? COLORS.primarySoft : Color.Transparent)
    .onClick(() => {
      this.go(entry.id);
    })
  }

  @Builder
  brand() {
    Row({ space: SPACING.sm }) {
      Text('H').fontSize(FONT.xl).fontWeight(FontWeight.Bold).fontColor(COLORS.onPrimary)
        .width(NAV.rowHeight - SPACING.md)
        .height(NAV.rowHeight - SPACING.md)
        .borderRadius(RADIUS.sm)
        .backgroundColor(COLORS.primary)
        .textAlign(TextAlign.Center)
        .alignSelf(ItemAlign.Center)
      Column({ space: 2 }) {
        Text('HMClash').fontSize(FONT.xl).fontWeight(FontWeight.Bold).fontColor(COLORS.textPrimary)
        Text('HarmonyOS · Clash').fontSize(FONT.xs).fontColor(COLORS.textMuted)
      }.alignItems(HorizontalAlign.Start)
    }
    .width('100%')
    .padding({ left: SPACING.lg, right: SPACING.lg, top: SPACING.lg, bottom: SPACING.lg })
  }

  @Builder
  topBar() {
    Row({ space: SPACING.sm }) {
      if (!this.persistentSidebar() && !isPrimaryNav(this.state.currentPage)) {
        Text('←')
          .fontSize(FONT.heading)
          .fontColor(COLORS.textPrimary)
          .width(NAV.topBarAction)
          .height(NAV.topBarAction)
          .textAlign(TextAlign.Center)
          .borderRadius(NAV.topBarAction / 2)
          .onClick(() => {
            this.backToHome();
          })
          .accessibilityText('返回首页')
      }
      Text(navEntryLabel(this.state.currentPage))
        .fontSize(FONT.xl)
        .fontWeight(FontWeight.Medium)
        .fontColor(COLORS.textPrimary)
        .maxLines(1)
        .layoutWeight(1)
    }
    .width('100%')
    .height(NAV.topBarHeight)
    .padding({ left: SPACING.md, right: SPACING.md })
    .backgroundColor(COLORS.card)
    .border({ width: { bottom: 1 }, color: COLORS.divider })
  }

  @Builder
  pageContent() {
    Row() {
      Column() {
        if (this.state.currentPage === 'home') {
          HomePage()
        } else if (this.state.currentPage === 'proxies') {
          ProxyPage()
        } else if (this.state.currentPage === 'profiles') {
          ProfilesPage()
        } else if (this.state.currentPage === 'connections') {
          ConnectionsPage()
        } else if (this.state.currentPage === 'traffic') {
          TrafficPage()
        } else if (this.state.currentPage === 'rules') {
          RulesPage()
        } else if (this.state.currentPage === 'logs') {
          LogsPage()
        } else {
          SettingsPage()
        }
      }
      .width('100%')
      .height('100%')
      .constraintSize({ maxWidth: CONTENT_MAX_WIDTH_VP })
    }
    .width('100%')
    .layoutWeight(1)
    .justifyContent(FlexAlign.Center)
    .backgroundColor(COLORS.background)
    .clip(true)
  }

  @Builder
  bottomNav() {
    Row({ space: 0 }) {
      ForEach(
        primaryNavEntries(),
        (entry: NavEntry) => {
          Column({ space: 4 }) {
            Text(entry.glyph)
              .fontSize(20)
              .lineHeight(24)
              .fontColor(entry.id === this.state.currentPage ? COLORS.primary : COLORS.textMuted)
              .height(24)
              .width('100%')
              .textAlign(TextAlign.Center)
            Text(entry.label)
              .fontSize(NAV.bottomBarLabel)
              .lineHeight(14)
              .fontWeight(entry.id === this.state.currentPage ? FontWeight.Medium : FontWeight.Normal)
              .fontColor(entry.id === this.state.currentPage ? COLORS.primary : COLORS.textMuted)
              .height(14)
              .width('100%')
              .textAlign(TextAlign.Center)
              .maxLines(1)
          }
          .layoutWeight(1)
          .height(NAV.bottomBarHeight)
          .justifyContent(FlexAlign.Center)
          .alignItems(HorizontalAlign.Center)
          .onClick(() => {
            this.go(entry.id);
          })
          .accessibilityText(entry.label)
        },
        (entry: NavEntry) => entry.id,
      )
    }
    .width('100%')
    .height(NAV.bottomBarHeight)
    .backgroundColor(COLORS.card)
    .border({ width: { top: 1 }, color: COLORS.divider })
  }

  build() {
    if (this.persistentSidebar()) {
      Row() {
        Column() {
          this.brand()
          Scroll() {
            Column() {
              ForEach(
                this.allSidebarEntries(),
                (entry: NavEntry) => {
                  this.navRow(entry)
                },
                (entry: NavEntry) => entry.id,
              )
            }
            .width('100%')
            .padding({ top: SPACING.sm })
          }
          .scrollBar(BarState.Off)
          .layoutWeight(1)
        }
        .width(NAV.sidebarWidth)
        .height('100%')
        .backgroundColor(COLORS.card)
        .border({ width: { right: 1 }, color: COLORS.divider })

        Column() {
          this.topBar()
          this.pageContent()
        }
        .width('100%')
        .layoutWeight(1)
        .height('100%')
        .backgroundColor(COLORS.background)
      }
      .width('100%')
      .height('100%')
      .onAreaChange((oldValue: Area, newValue: Area) => {
        const width = Number(newValue.width);
        if (Number.isFinite(width) && width > 0) this.widthVp = width;
      })
    } else {
      Column() {
        this.topBar()
        this.pageContent()
        this.bottomNav()
      }
      .width('100%')
      .height('100%')
      .backgroundColor(COLORS.background)
      .onAreaChange((oldValue: Area, newValue: Area) => {
        const width = Number(newValue.width);
        if (Number.isFinite(width) && width > 0) this.widthVp = width;
      })
    }
  }
}
