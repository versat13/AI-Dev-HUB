import { useEffect, useMemo, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import {
  AI_SERVICES,
  answerMarkdown,
  buildPrompt,
  getServices,
  promptLangs,
  serviceUrl,
  resolveTemplates,
  sectionTitle,
  type AiServiceId,
} from '@/lib/ai';
import {
  addAiAnswer,
  answerParts,
  applyAnswer,
  deleteAiAnswer,
  listAiAnswers,
  listCustomTemplates,
} from '@/lib/ai-db';
import { getLocale, t } from '@/lib/i18n';
import { getSettings, setSettings } from '@/lib/settings';
import type { AiAnswer, AiServiceCfg, Fragment, Scrap } from '@/lib/types';
import { copyText } from './clipboard';
import { formatDateTime, formatRelative, fragLabel } from './format';
import { apiMessage } from '@/lib/ai-run';
import { useAiJobs, useLive } from './hooks';
import { runAi } from './ai-run-ui';
import { getGeminiKey } from '@/lib/ai-run';
import { TemplateOptions, forSingle } from './TemplateSelect';
import { noteSources } from '@/lib/notes';
import { loadVocab } from '@/lib/classify-db';

const SERVICE_NAMES: Record<string, string> = { ...Object.fromEntries(AI_SERVICES.map((s) => [s.id, s.name])), 'gemini-api': 'Gemini API' };

function AnswerCard({ a, scrap, recipe }: { a: AiAnswer; scrap: Scrap; recipe?: string }) {
  const [showRaw, setShowRaw] = useState(a.parseStatus === 'failed');
  const [note, setNote] = useState('');
  const lang = getLocale();
  const next = a.sections.find((s) => s.key === 'nextPrompt')?.body;
  const status =
    a.parseStatus === 'ok' ? t('aiParsedOk') : a.parseStatus === 'partial' ? t('aiParsedPartial') : t('aiParsedFailed');
  const parts = answerParts(a);
  const canApply = !!parts.body || (!!parts.title && parts.title !== scrap.title);
  // 見出しと要点を先に見せ、残りは折りたたむ
  const isHead = (k: string) => k === 'headline' || k === 'jaTitle';
  const isLead = (k: string) => k === 'summary' || k === 'intro' || k === 'output'; // 自由形式は「出力」が主役
  const lead = a.sections.filter((s) => isLead(s.key));
  const rest = a.sections.filter((s) => !isHead(s.key) && !isLead(s.key));

  const copy = async (text: string) => setNote((await copyText(text)) ? t('copied') : t('copyFailed'));
  const Section = ({ k, body }: { k: string; body: string }) => (
    <div class={`sec sec-${k}`}>
      {k !== 'intro' && <dt>{sectionTitle(k, lang)}</dt>}
      {/* AIの回答はプレーンテキストとして表示する（HTML・Markdownとして解釈しない） */}
      <dd><pre class="frag-text">{body}</pre></dd>
    </div>
  );

  return (
    <li class="answer">
      <div class="answer-head">
        {recipe && <strong class="answer-recipe">{recipe}</strong>}
        <span>{SERVICE_NAMES[a.service ?? ''] ?? (a.service || t('aiServiceOther'))}</span>
        <time title={formatDateTime(a.createdAt)}>{formatRelative(a.createdAt)}</time>
        <span class={`badge parse-${a.parseStatus}`}>{status}</span>
        <span class="spacer" />
        <button class="link" onClick={() => setShowRaw(!showRaw)} aria-expanded={showRaw}>
          {showRaw ? t('aiHideRaw') : t('aiShowRaw')}
        </button>
      </div>
      {!showRaw && (
        <>
          {parts.title && <p class="answer-headline">{parts.title}</p>}
          <dl class="answer-sections">
            {lead.map((s) => <Section key={s.key} k={s.key} body={s.body} />)}
          </dl>
          {rest.length > 0 && (
            <details class="answer-more">
              <summary>{t('aiMoreSections', rest.length)}</summary>
              <dl class="answer-sections">
                {rest.map((s) => <Section key={s.key} k={s.key} body={s.body} />)}
              </dl>
            </details>
          )}
        </>
      )}
      {showRaw && (
        <>
          {a.parseStatus === 'failed' && <p class="help">{t('aiRawOnlyNote')}</p>}
          <pre class="frag-text">{a.raw}</pre>
        </>
      )}
      <div class="answer-actions">
        {canApply && (
          <button
            onClick={async () => {
              const r = await applyAnswer(scrap.id, parts);
              setNote(r.titleChanged || r.fragmentAdded ? t('translationApplied') : t('translationAlready'));
            }}
          >
            {parts.body ? t('translationApply') : t('applyHeadline')}
          </button>
        )}
        <button onClick={() => copy(answerMarkdown(a, lang))} title={t('aiCopyResultTitle')}>{t('aiCopyResult')}</button>
        {next && <button onClick={() => copy(next)}>{t('aiCopyNextPrompt')}</button>}
        <button class="link" onClick={() => copy(a.raw)}>{t('aiCopyRaw')}</button>
        <button
          class="link"
          onClick={async () => {
            if (window.confirm(t('confirmDeleteAnswer'))) await deleteAiAnswer(a.id);
          }}
        >
          {t('fragDelete')}
        </button>
        {note && <span class="muted" role="status">{note}</span>}
      </div>
    </li>
  );
}

/** 詳細画面の「AI」欄: プロンプトを作ってコピー／AIサービスを開く、回答を貼り付けて保存 */
export function AiPanel({ scrap, frags }: { scrap: Scrap; frags: Fragment[] }) {
  const custom = useLive(listCustomTemplates, []) ?? [];
  const answers = useLive(() => listAiAnswers(scrap.id), [scrap.id]) ?? [];
  const lang = getLocale();
  const [promptMode, setPromptMode] = useState<'en' | 'native'>('en');
  const [temporaryChat, setTemporaryChat] = useState(true);
  const [services, setServices] = useState<AiServiceCfg[]>(AI_SERVICES);
  const [direct, setDirect] = useState(true);
  const [autoSend, setAutoSend] = useState(false);
  const [uiCode, setUiCode] = useState<string>(lang);
  const langs = promptLangs(lang, promptMode, uiCode);
  const isNote = scrap.kind === 'note';
  // ノートは元の項目たちが資料。まとめる（ノート用）のプロンプトはノートでだけ選べる
  const sources = useLive(async () => (isNote ? await noteSources(scrap) : null), [scrap.id, (scrap.sourceIds ?? []).join()]);
  const templates = useMemo(() => {
    const all = resolveTemplates(custom, lang, langs.bodyLang);
    return isNote ? all : forSingle(all);
  }, [custom, lang, langs.bodyLang, isNote]);

  const [templateId, setTemplateId] = useState<string | null>(null);
  const [includeMemo, setIncludeMemo] = useState(false);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [note, setNote] = useState('');
  const [raw, setRaw] = useState('');
  const [destination, setDestination] = useState('chatgpt');
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [service, setService] = useState<AiServiceId>('chatgpt');
  const [lastService, setLastService] = useState<AiServiceId | null>(null);

  const [applyHeadline, setApplyHeadline] = useState(true);
  const [askOpen, setAskOpen] = useState(false);
  const [recipeFilter, setRecipeFilter] = useState<string | null>(null);
  const jobs = useAiJobs();
  const apiJob = jobs[scrap.id];
  const hasKey = !!useLive(getGeminiKey, []);
  useEffect(() => {
    void getSettings().then((s) => {
      setTemplateId((cur) => cur ?? s.aiTemplateId); // 読み込み前に選んだものは上書きしない
      setApplyHeadline(s.aiApplyHeadline);
      setPromptMode(s.aiPromptLang);
      setTemporaryChat(s.aiTemporaryChat);
      setDirect(s.aiDirect);
      const available = getServices(s.aiServices);
      setServices(available);
      setDestination(s.aiButtonService === 'gemini-api' || available.some(x => x.id === s.aiButtonService) ? s.aiButtonService : available[0]!.id);
      setReady(true);
      setAutoSend(s.aiAutoSend);
      // 回答の言語: 表示言語を固定していればそれ、自動ならブラウザの言語（日英以外も可）
      setUiCode(s.locale === 'auto' ? browser.i18n.getUILanguage() : lang);
    });
  }, []);
  useEffect(() => setExcluded(new Set()), [scrap.id]);

  const tpl = templates.find((x) => x.id === templateId) ?? templates[0]!;
  const used = frags.filter((f) => !excluded.has(f.id));
  // 資料の項目名（本文・投稿者など）もプロンプトの言語にそろえる
  const vocab = useLive(loadVocab, []); // 分類で使い回させる既存の話題・種類
  const prompt = buildPrompt(tpl, scrap, used, langs, (l) => fragLabel(l, langs.bodyLang), sources ?? undefined, vocab ?? undefined, includeMemo);

  const target = services.find((x) => x.id === destination);
  const api = destination === 'gemini-api';
  const action = api || (direct && (autoSend || target?.autoSend)) ? 'sendTo' : direct ? 'fillAt' : 'copyOpen';
  const targetName = api ? t('geminiApiName') : target?.name ?? '';
  const unavailable = !ready || busy || !prompt.trim() || (isNote && !sources?.length);
  async function submitPrompt() {
    if (unavailable) return;
    setBusy(true);
    setNote('');
    try {
      if (!api) {
        if (target) await copyPrompt(target);
        return;
      }
      if (!hasKey) return setNote(t('geminiNoKey'));
      await runAi(await getSettings(), scrap.id, {
        serviceId: 'gemini-api', templateId: tpl.id, reviewedPrompt: prompt,
        fragmentIds: used.length === frags.length ? undefined : used.map((f) => f.id),
      });
    } catch {
      setNote(t('aiRunFailed'));
    } finally {
      setBusy(false);
    }
  }

  async function chooseTemplate(id: string) {
    setTemplateId(id);
    await setSettings({ aiTemplateId: id });
  }

  async function copyPrompt(open?: AiServiceCfg) {
    // ボタン一つ方式: そのサイトへのアクセスを（初回だけ）許可してもらい、入力と取り込みを自動にする。
    // 許可の確認はクリックの直後に出す必要があるので、コピーより先に行う
    if (open && direct) {
      const origins = [new URL(serviceUrl(open, temporaryChat)).origin + '/*'];
      let granted = false;
      try {
        granted = (await browser.permissions.contains({ origins })) || (await browser.permissions.request({ origins }));
      } catch {
        granted = false;
      }
      if (granted) {
        void copyText(prompt); // 予備としてクリップボードにも入れておく
        setService(open.id);
        setLastService(open.id);
        setNote(t('aiDirectOpened', open.name));
        const result = await browser.runtime.sendMessage({
          type: 'ai-open',
          url: serviceUrl(open, temporaryChat),
          bridge: {
            prompt,
            autoSend: autoSend || open.autoSend,
            sel: { composer: open.composerSel, send: open.sendSel, answer: open.answerSel },
            scrapId: scrap.id,
            service: open.id,
            templateId: tpl.id,
            expected: tpl.sections,
            labels: {
              capture: t('bridgeCapture'),
              saved: t('bridgeSaved'),
              notFound: t('bridgeNotFound'),
              failed: t('bridgeFailed'),
              filled: autoSend || open.autoSend ? t('bridgeSent') : t('bridgeFilled'),
              auto: t('bridgeAuto'),
            },
          },
        });
        if (!result?.ok) setNote(t('aiRunFailed'));
        return;
      }
    }
    const ok = await copyText(prompt);
    setNote(ok ? (open ? t('aiCopiedAndOpen', open.name) : t('copied')) : t('copyFailed'));
    if (open) {
      setService(open.id);
      setLastService(open.id);
      await browser.tabs.create({ url: serviceUrl(open, temporaryChat) });
    }
  }

  async function saveAnswer() {
    if (!raw.trim()) return;
    const saved = await addAiAnswer({
      scrapId: scrap.id,
      raw,
      service,
      templateId: tpl.id,
      fragmentIds: used.length === frags.length ? undefined : used.map((f) => f.id),
      expected: tpl.sections,
      applyToScrap: applyHeadline,
    });
    setRaw('');
    setRecipeFilter(null);
    setAskOpen(false); // 保存したら回答を主役にする
    setNote(saved.applied?.titleChanged ? t('aiAnswerSavedTitled') : t('aiAnswerSaved'));
  }

  // 手順（聞く→貼る）。回答がまだないときは先頭に大きく、回答があるときは回答の下に折りたたむ
  const steps = (
    <>
      <div class="ai-step">
        <h4>{t('aiStepAsk')}</h4>
        <div class="ai-ask">
          <div class="tpl-row">
          <label class="field">
            <span>{t('aiTemplate')}</span>
            <select value={tpl.id} onChange={(e) => chooseTemplate((e.target as HTMLSelectElement).value)}>
              <TemplateOptions templates={templates} />
            </select>
          </label>
          {lang !== 'en' && (
            <div class="seg" role="group" aria-label={t('aiPromptLang')} title={t('aiPromptLangHelp')}>
              {(['en', 'native'] as const).map((m) => (
                <button
                  key={m}
                  aria-pressed={promptMode === m}
                  onClick={async () => {
                    setPromptMode(m);
                    await setSettings({ aiPromptLang: m });
                  }}
                >
                  {m === 'en' ? 'EN' : t('aiPromptNative')}
                </button>
              ))}
            </div>
          )}
          </div>

          {!isNote && frags.length > 0 && (
            <details class="ai-frags">
              <summary>{t('aiFragsUsed', used.length, frags.length)}</summary>
              {frags.map((f, i) => (
                <label class="check" key={f.id}>
                  <input
                    type="checkbox"
                    checked={!excluded.has(f.id)}
                    onChange={(e) => {
                      const next = new Set(excluded);
                      if ((e.target as HTMLInputElement).checked) next.delete(f.id);
                      else next.add(f.id);
                      setExcluded(next);
                    }}
                  />
                  {i + 1}. {fragLabel(f.fieldLabel)}
                  {f.anchor ? ` ${f.anchor}` : ''} — {f.text.slice(0, 40)}
                </label>
              ))}
            </details>
          )}

          {(scrap.memo || sources?.some(s => s.scrap.memo)) && (
            <label class="check"><input type="checkbox" checked={includeMemo}
              onChange={e => setIncludeMemo(e.currentTarget.checked)} />{t('includeMemo')}</label>
          )}
          <details class="ai-preview">
            <summary>{t('aiPreview', prompt.length)}</summary>
            <pre class="frag-text">{prompt}</pre>
          </details>
          <label class="field">
            <span>{t('destination')}</span>
            <select class="destination" value={destination} onChange={(e) => { setDestination(e.currentTarget.value); setNote(''); }}>
              {services.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              <option value="gemini-api">{t('geminiApiName')}</option>
            </select>
          </label>
          <div class="send-actions">
            <button class="primary" disabled={unavailable || (api && apiJob?.state === 'running')} onClick={submitPrompt}>
              {busy ? t('aiRunning') : t(action, targetName)}
            </button>
            <button disabled={unavailable} onClick={() => copyPrompt()}>{t('aiCopyPrompt')}</button>
          </div>
          {api && apiJob?.state === 'done' && <p class="note-line" role="status">{t('aiRunDone')}</p>}
          {apiJob?.state === 'failed' && apiJob.reason && <p class="note-line warn" role="status">{t('aiRunFailed')}: {apiMessage(apiJob.reason)}</p>}
          {note && <p class="note-line" role="status">{note}</p>}
        </div>
      </div>

      <details class="ai-step manual-answer">
        <summary>{t('aiStepPaste')}</summary>
        <div class="ai-paste">
          <textarea
            rows={4}
            value={raw}
            placeholder={t('aiPastePlaceholder')}
            aria-label={t('aiPasteLabel')}
            onInput={(e) => setRaw((e.target as HTMLTextAreaElement).value)}
          />
          <div class="ai-buttons">
            <select
              aria-label={t('aiService')}
              value={service}
              onChange={(e) => setService((e.target as HTMLSelectElement).value)}
            >
              {services.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
              <option value="other">{t('aiServiceOther')}</option>
            </select>
            <button class="primary" disabled={!raw.trim()} onClick={saveAnswer}>{t('aiSaveAnswer')}</button>
          </div>
          <label class="check small">
            <input
              type="checkbox"
              checked={applyHeadline}
              onChange={async (e) => {
                const v = (e.target as HTMLInputElement).checked;
                setApplyHeadline(v);
                await setSettings({ aiApplyHeadline: v });
              }}
            />
            {t('aiApplyHeadline')}
          </label>
          {lastService && <p class="help">{t('aiPasteHint')}</p>}
        </div>
      </details>

    </>
  );

  // 回答に使ったレシピ（新しい回答の順）。消したレシピの回答は「その他」にまとめる
  const recipeIds = [...new Set(answers.map((a) => a.templateId ?? ''))];
  const shownRecipe = recipeFilter && recipeIds.includes(recipeFilter) ? recipeFilter : null;
  const recipeName = (id: string) => templates.find((x) => x.id === id)?.name ?? t('aiRecipeOther');

  return (
    <section class="ai-panel" aria-label={t('aiSection')}>
      {answers.length === 0 ? (
        steps
      ) : (
        <>
          <details class="ai-step ai-answers-fold" key={answers[0]?.id} open>
            <summary>{t('aiAnswers', answers.length)}</summary>
            {recipeIds.length > 1 && (
              <div class="chips recipe-chips" role="group" aria-label={t('aiFilterByRecipe')}>
                <button class="chip toggle-chip" aria-pressed={!shownRecipe} onClick={() => setRecipeFilter(null)}>
                  {t('aiFilterAll')} {answers.length}
                </button>
                {recipeIds.map((id) => (
                  <button key={id} class="chip toggle-chip" aria-pressed={shownRecipe === id} onClick={() => setRecipeFilter(id)}>
                    {recipeName(id)} {answers.filter((a) => (a.templateId ?? '') === id).length}
                  </button>
                ))}
              </div>
            )}
            <ul class="answers">
              {answers
                .filter((a) => !shownRecipe || (a.templateId ?? '') === shownRecipe)
                .map((a) => (
                  <AnswerCard key={a.id} a={a} scrap={scrap} recipe={recipeName(a.templateId ?? '')} />
                ))}
            </ul>
          </details>
          <details class="ai-again" open={askOpen} onToggle={(e) => setAskOpen((e.target as HTMLDetailsElement).open)}>
            <summary>{t('aiAskAgain')}</summary>
            {steps}
          </details>
        </>
      )}
    </section>
  );
}
