import { resolveTemplates, type Lang } from '@/lib/ai';
import { listCustomTemplates } from '@/lib/ai-db';
import { getLocale, t } from '@/lib/i18n';
import {
  handleMdDir,
  loadMdItems,
  mdBundleName,
  multiSourcePrompt,
  savedMdFolder,
  saveMdFolder,
  scrapsMarkdown,
  writeMdFiles,
} from '@/lib/markdown';
import { folderPermission } from '@/lib/sync';
import type { MdExportOptions } from '@/lib/types';
import { copyText } from './clipboard';
import { fragLabel } from './format';

// 書き出し・コピーの画面側。結果は利用者に見せる一文で返す。

async function namers() {
  const lang = getLocale() as Lang;
  const tpls = resolveTemplates(await listCustomTemplates(), lang);
  return { lang, recipe: (id: string) => tpls.find((x) => x.id === id)?.name ?? id, label: (l: string) => fragLabel(l) };
}

export async function copyMarkdown(ids: string[], opts: MdExportOptions): Promise<string> {
  const { lang, recipe, label } = await namers();
  const items = await loadMdItems(ids);
  const ok = await copyText(scrapsMarkdown(items, opts, lang, recipe, label));
  return ok ? t('mdCopied', items.length) : t('copyFailed');
}

export async function downloadMarkdown(ids: string[], opts: MdExportOptions): Promise<string> {
  const { lang, recipe, label } = await namers();
  const items = await loadMdItems(ids);
  const blob = new Blob([scrapsMarkdown(items, opts, lang, recipe, label)], { type: 'text/markdown' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  // 1件ならタイトルをファイル名に
  a.download = items.length === 1 ? `${items[0]!.scrap.title.replace(/[\\/:*?"<>|]/g, ' ').slice(0, 80).trim() || 'scrap'}.md` : mdBundleName();
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return t('mdDownloaded', items.length);
}

type Picker = (o: { mode: 'readwrite'; id?: string }) => Promise<FileSystemDirectoryHandle>;

/** 1件1ファイルでフォルダに書き出す。choose なら（または未設定なら）フォルダを選び直す */
export async function writeMarkdownFolder(ids: string[], opts: MdExportOptions, choose = false): Promise<string> {
  // フォルダの選択と許可はクリックの直後に出す必要があるので、データを読むより先に行う
  let dir = choose ? null : await savedMdFolder();
  if (dir && (await folderPermission(dir, true)) !== 'granted') dir = null;
  if (!dir) {
    const pick = (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker;
    if (!pick) return t('syncUnsupported');
    try {
      dir = await pick({ mode: 'readwrite', id: 'scrapai-md' });
    } catch {
      return ''; // 選ぶのをやめた
    }
    await saveMdFolder(dir);
  }
  const { lang, recipe, label } = await namers();
  const r = await writeMdFiles(handleMdDir(dir), await loadMdItems(ids), opts, lang, recipe, label);
  return t('mdWritten', dir.name, r.created, r.updated);
}

export async function copyMultiPrompt(ids: string[]): Promise<string> {
  const { lang, label } = await namers();
  const items = await loadMdItems(ids);
  const ok = await copyText(multiSourcePrompt(items, lang, label));
  return ok ? t('mdPromptCopied', items.length) : t('copyFailed');
}
