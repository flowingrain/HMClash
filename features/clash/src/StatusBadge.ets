import { FONT, RADIUS, SPACING, toneColors } from '@hmclash/shared';
import type { SemanticTone, ToneColors } from '@hmclash/shared';

/** 统一的状态胶囊/徽标：前景与底色来自语义色体系。 */
@Component
export struct StatusBadge {
  @Prop text: string = '';
  @Prop tone: string = 'neutral';

  private resolveTone(): SemanticTone {
    if (this.tone === 'primary') return 'primary';
    if (this.tone === 'success') return 'success';
    if (this.tone === 'danger') return 'danger';
    if (this.tone === 'warning') return 'warning';
    return 'neutral';
  }

  private tonePair(): ToneColors {
    return toneColors(this.resolveTone());
  }

  build() {
    Text(this.text)
      .fontSize(FONT.xs)
      .fontColor(this.tonePair().foreground)
      .backgroundColor(this.tonePair().background)
      .padding({ left: SPACING.sm, right: SPACING.sm, top: 2, bottom: 2 })
      .borderRadius(RADIUS.pill)
      .maxLines(1)
  }
}
