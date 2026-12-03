import type { RecipeGroup, ResolvedTemplate } from '@/lib/ai';
import { t } from '@/lib/i18n';

const GROUPS: RecipeGroup[] = ['combine', 'understand', 'create', 'custom']; // combine はノートのときだけ渡される

export function groupLabel(g: RecipeGroup): string {
  return g === 'understand'
    ? t('recipeGroupUnderstand')
    : g === 'create'
      ? t('recipeGroupCreate')
      : g === 'combine'
        ? t('recipeGroupCombine')
        : t('recipeGroupCustom');
}

/** 1件に使うプロンプト（まとめる＝ノート用を除く） */
export const forSingle = (list: ResolvedTemplate[]) => list.filter((x) => x.group !== 'combine');

/** プロンプト（レシピ）の選択肢。「読み解く」「作る」「自作」に分けて並べる */
export function TemplateOptions({ templates }: { templates: ResolvedTemplate[] }) {
  return (
    <>
      {GROUPS.map((g) => {
        const list = templates.filter((x) => x.group === g);
        if (!list.length) return null;
        return (
          <optgroup key={g} label={groupLabel(g)}>
            {list.map((x) => (
              <option key={x.id} value={x.id}>{x.name}</option>
            ))}
          </optgroup>
        );
      })}
    </>
  );
}
