import { useEffect, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { getServices, resolveTemplates } from '@/lib/ai';
import { listCustomTemplates } from '@/lib/ai-db';
import { BATCH_KEY, batchActive, stalledJob, type Batch } from '@/lib/ai-batch';
import { getLocale, t } from '@/lib/i18n';
import { getSettings } from '@/lib/settings';
import { GEMINI_API, type Settings } from '@/lib/types';
import { startAiBatch } from './ai-run-ui';
import { useAiJobs, useLive } from './hooks';
import { TemplateOptions } from './TemplateSelect';

// v1.3.11（改善計画 B）: 一括AI。一括バーのメニューと、進み具合の帯

export function useAiBatch(): Batch | null {
  const [b, setB] = useState<Batch | null>(null);
  useEffect(() => {
    void browser.storage.session.get(BATCH_KEY).then((r) => setB((r[BATCH_KEY] as Batch | undefined) ?? null));
    const on = (c: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === 'session' && c[BATCH_KEY]) setB((c[BATCH_KEY].newValue as Batch | undefined) ?? null);
    };
    browser.storage.onChanged.addListener(on);
    return () => browser.storage.onChanged.removeListener(on);
  }, []);
  return b;
}

const REASONS: Record<string, string> = {
  busy: 'aiBatchBusy',
  'no-key': 'geminiNoKey',
  permission: 'aiBatchNoPermission',
  'bad-url': 'aiBatchBadUrl',
};

/** 一括バー「AI」のメニューの中身: プロンプト・送り先を選んで、選んだ項目に順に実行する */
export function BulkAiMenu({ ids, close, onNote }: { ids: string[]; close: () => void; onNote: (s: string) => void }) {
  const lang = getLocale();
  const custom = useLive(listCustomTemplates, []) ?? [];
  const templates = resolveTemplates(custom, lang);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [templateId, setTemplateId] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [skip, setSkip] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void getSettings().then((s) => {
      setSettings(s);
      setTemplateId(s.aiButtonTemplateId);
      setServiceId(s.aiButtonService);
    });
  }, []);
  if (!settings) return null;
  const services = getServices(settings.aiServices);

  async function start() {
    setBusy(true);
    const r = await startAiBatch(settings!, { ids, serviceId, templateId, skipExisting: skip });
    setBusy(false);
    if (!r.ok) return onNote(t(REASONS[r.reason ?? ''] ?? 'aiBatchFailed'));
    onNote(r.total ? t('aiBatchStarted', r.total, r.skipped ?? 0) : t('aiBatchNothing', r.skipped ?? 0));
    close();
  }

  return (
    <div class="pop-form" onPointerDown={(e) => e.stopPropagation()}>
      <label class="field">
        <span>{t('aiTemplate')}</span>
        <select value={templateId} onChange={(e) => setTemplateId((e.target as HTMLSelectElement).value)}>
          <TemplateOptions templates={templates} />
        </select>
      </label>
      <label class="field">
        <span>{t('aiBatchService')}</span>
        <select value={serviceId} onChange={(e) => setServiceId((e.target as HTMLSelectElement).value)}>
          {services.filter((s) => s.builtIn).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          <option value={GEMINI_API}>{t('geminiApiName')}</option>
          {services.filter((s) => !s.builtIn).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      <label class="check small">
        <input type="checkbox" checked={skip} onChange={(e) => setSkip((e.target as HTMLInputElement).checked)} />
        {t('aiBatchSkip')}
      </label>
      <p class="help">{serviceId === GEMINI_API ? t('aiBatchHelpApi') : t('aiBatchHelpTab')}</p>
      <button class="primary" disabled={busy || !ids.length} onClick={start}>{t('aiBatchRun', ids.length)}</button>
    </div>
  );
}

/** 一括AIの進み具合。動いている間と、終わってから閉じるまで出す */
export function BatchStatus() {
  const b = useAiBatch();
  const jobs = useAiJobs();
  const custom = useLive(listCustomTemplates, []) ?? [];
  // 連絡が途絶えた項目は失敗にして次へ進める（背景ページが眠って見張りが止まったとき用）
  useEffect(() => {
    if (!batchActive(b) || !b.current) return;
    const id = b.current;
    const h = window.setInterval(() => {
      const job = jobs[id];
      if (job && stalledJob(job)) void browser.runtime.sendMessage({ type: 'ai-job', scrapId: id, state: 'failed', reason: 'stalled' });
    }, 10_000);
    return () => window.clearInterval(h);
  }, [b?.current, jobs[b?.current ?? '']?.at]);
  if (!b) return null;
  const active = b.finishedAt == null;
  const name = resolveTemplates(custom, getLocale()).find((x) => x.id === b.templateId)?.name ?? b.templateId;
  const finished = b.done + b.failed;
  const pct = b.total ? Math.round((finished / b.total) * 100) : 100;
  const why = b.failures.map((f) => f.reason).join(', ');
  return (
    <div class={`batch-status${active ? '' : ' done'}`} role="status">
      <span class="batch-mark" aria-hidden="true">✦</span>
      <strong>{t('aiBatchTitle', name)}</strong>
      <span class="batch-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
      <span>
        {active
          ? b.stopped
            ? t('aiBatchStopping', finished, b.total)
            : t('aiBatchProgress', finished, b.total)
          : t('aiBatchDone', b.done, b.total)}
      </span>
      {b.failed > 0 && <span class="warn" title={why}>{t('aiBatchFailedCount', b.failed)}</span>}
      {b.skipped > 0 && <span class="muted">{t('aiBatchSkipped', b.skipped)}</span>}
      <span class="spacer" />
      {active ? (
        !b.stopped && <button class="link" onClick={() => void browser.runtime.sendMessage({ type: 'ai-batch-stop' })}>{t('aiBatchStop')}</button>
      ) : (
        <button class="link" onClick={() => void browser.runtime.sendMessage({ type: 'ai-batch-clear' })}>{t('close')}</button>
      )}
    </div>
  );
}
