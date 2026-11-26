import {
  BlockNoteSchema,
  combineByGroup,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
  type BlockNoteEditor,
  type BlockSchema,
  type BlockSpecs,
  type InlineContentSchema,
  type CustomInlineContentConfig,
  type InlineContentSpec,
  type StyleSchema,
} from "@blocknote/core";
import * as locales from "@blocknote/core/locales";
import {
  getDefaultReactSlashMenuItems,
  type DefaultReactSuggestionItem,
} from "@blocknote/react";
import {
  getMultiColumnSlashMenuItems,
  locales as multiColumnLocales,
  multiColumnDropCursor,
  withMultiColumn,
} from "@blocknote/xl-multi-column";

export { multiColumnDropCursor };

export const dashboardBlockNoteDictionary = {
  ...locales.en,
  multi_column: multiColumnLocales.en,
};

/**
 * Dashboard BlockNote schema: default blocks + custom specs + official columns, and default
 * inline content plus any extra inline specs (e.g. the live value).
 */
export function createDashboardSchema<
  ExtraBlockSpecs extends BlockSpecs,
  ExtraInlineSpecs extends Record<string, InlineContentSpec<CustomInlineContentConfig>> = Record<never, never>,
>(extraBlockSpecs: ExtraBlockSpecs, extraInlineContentSpecs?: ExtraInlineSpecs) {
  return withMultiColumn(
    BlockNoteSchema.create({
      blockSpecs: {
        ...defaultBlockSpecs,
        ...extraBlockSpecs,
      },
      inlineContentSpecs: {
        ...defaultInlineContentSpecs,
        ...(extraInlineContentSpecs ?? ({} as ExtraInlineSpecs)),
      },
    })
  );
}

export function getDashboardSlashMenuItems<
  B extends BlockSchema,
  I extends InlineContentSchema,
  S extends StyleSchema,
>(
  editor: BlockNoteEditor<B, I, S>,
  extraItems: DefaultReactSuggestionItem[] = []
): DefaultReactSuggestionItem[] {
  return combineByGroup(
    getDefaultReactSlashMenuItems(editor),
    getMultiColumnSlashMenuItems(editor) as DefaultReactSuggestionItem[],
    extraItems
  );
}
