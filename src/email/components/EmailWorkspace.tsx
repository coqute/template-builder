import { useState } from 'react';
import { Allotment } from 'allotment';
import { toast } from 'sonner';
import { AlertCircle } from 'lucide-react';
import { HtmlPreview, ZoomToggle, type ZoomMode } from '../../components/HtmlPreview';
import type { EmailRenderResult, EmailTemplate, EmailDocState } from '../types';
import { EmailFieldForm } from './EmailFieldForm';
import { RichBodyEditor } from './RichBodyEditor';
import { Segmented } from '../../components/Segmented';

interface Props {
  /** 현재 doc.templateId가 해석된 템플릿 — 오버레이 미로드/삭제 시 undefined */
  template?: EmailTemplate;
  /** 드롭다운 목록 (호출부가 프로필·오버레이 버전으로 memo) */
  templates: EmailTemplate[];
  doc: EmailDocState;
  bodyKey: number;
  rendered?: EmailRenderResult;
  /** 템플릿 해석/렌더 실패 메시지 */
  error?: string;
  onTemplateChange: (id: string) => void;
  onField: (key: string, value: string) => void;
  /** 손으로 고른 날짜 칸을 다시 오늘을 따라가게 ([오늘로]) */
  onFollowToday?: (key: string) => void;
  onBody: (html: string) => void;
  onSubject: (subject: string) => void;
  onRegenerateSubject: () => void;
  zoom: ZoomMode;
  onZoomChange: (z: ZoomMode) => void;
}

const EMAIL_CANVAS_WIDTH = 680;

export function EmailWorkspace({
  template,
  templates,
  doc,
  bodyKey,
  rendered,
  error,
  onTemplateChange,
  onField,
  onFollowToday,
  onBody,
  onSubject,
  onRegenerateSubject,
  zoom,
  onZoomChange,
}: Props) {
  const [leftTab, setLeftTab] = useState<'fields' | 'body'>('fields');
  // hasBody=false 템플릿(출입정보 등)은 본문 탭 없음 → 입력항목 강제
  const effectiveTab: 'fields' | 'body' = template?.hasBody ? leftTab : 'fields';
  const templateMissing = !templates.some((t) => t.id === doc.templateId);
  const [percent, setPercent] = useState(0);
  const auto = doc.subject === undefined;
  const cc = template?.recipientCc ?? [];

  // 서식 고르기 — 서식을 읽지 못해도 늘 보인다(서식 폴더를 다시 읽어 지금 서식이 사라졌을 때 다른 것을 고를 길)
  const picker = (
    <select
      aria-label="서식"
      title="서식 — 바꾸면 칸과 보낼 메일의 모양이 바뀝니다"
      value={doc.templateId}
      onChange={(e) => onTemplateChange(e.target.value)}
      className="tb-select min-w-0"
    >
      {templateMissing && (
        <option value={doc.templateId} disabled>
          (찾을 수 없음) {doc.templateId}
        </option>
      )}
      {templates.map((t) => (
        <option key={t.id} value={t.id}>
          {t.name}
        </option>
      ))}
    </select>
  );

  return (
    <div className="flex h-full flex-col">
      {!template ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-fg-muted">
          <AlertCircle size={20} style={{ color: 'var(--stamp-red)' }} />
          <p className="text-head font-semibold leading-5 text-fg">
            서식을 찾을 수 없습니다: <code className="font-mono">{doc.templateId}</code>
          </p>
          <p className="max-w-[460px] text-note leading-relaxed">
            {error ?? '팀 · 개인 서식을 아직 읽지 못했거나 폴더에서 지워졌습니다.'} 다른 서식을 고르거나, 설정(F1)에서 서식 폴더를 확인한 뒤
            [다시 불러오기]를 누르세요. 적어 둔 값은 그대로 남아 있습니다.
          </p>
          {picker}
        </div>
      ) : (
        <main className="min-h-0 flex-1">
          <Allotment defaultSizes={[44, 56]}>
            {/* 왼쪽: 채울 칸 — 머리 줄에서 서식을 고르고, 칸과 본문을 오간다 */}
            <Allotment.Pane minSize={360}>
              <div className="flex h-full flex-col">
                <div className="tb-pane-h">
                  {picker}
                  {template.hasBody && (
                    <div className="ml-auto">
                      <Segmented
                        label="쓰는 곳"
                        value={effectiveTab}
                        onChange={setLeftTab}
                        options={[
                          { value: 'fields', label: '입력항목', hint: '표에 들어갈 칸을 채웁니다' },
                          { value: 'body', label: template.bodyLabel ?? '본문', hint: '글 · 그림 · 표를 자유롭게 씁니다' },
                        ]}
                      />
                    </div>
                  )}
                </div>
                <div className="min-h-0 flex-1">
                  {effectiveTab === 'fields' ? (
                    <div className="h-full overflow-auto px-4 pb-6 pt-3">
                      <EmailFieldForm
                        template={template}
                        values={doc.fieldValues}
                        onChange={onField}
                        autoDates={doc.autoDates}
                        onFollowToday={onFollowToday}
                      />
                    </div>
                  ) : (
                    <RichBodyEditor
                      key={bodyKey}
                      initialHtml={doc.bodyHtml}
                      onChange={onBody}
                      placeholder={template.bodyPlaceholder}
                      presets={template.bodyPresets}
                      onImageOversize={() =>
                        toast.warning('이미지가 1.5MB를 초과합니다. Gmail에서 직접 첨부를 권장합니다.')
                      }
                      onImageError={(reason) => toast.error(`이미지를 넣지 못했습니다: ${reason}`)}
                    />
                  )}
                </div>
              </div>
            </Allotment.Pane>

            {/* 오른쪽: 보낼 메일 — 받는 사람 · 제목 · 본문이 받는 쪽에서 보이는 순서 그대로다 */}
            <Allotment.Pane minSize={380}>
              <div className="flex h-full flex-col">
                <div className="tb-pane-h">
                  <b>보낼 메일</b>
                  <div className="ml-auto">
                    <ZoomToggle zoom={zoom} onZoomChange={onZoomChange} percent={percent} />
                  </div>
                </div>
                <div className="em-head">
                  {template.recipientHint && (
                    <div>
                      <span>받는 사람</span>
                      <p title={cc.length ? `참조 ${cc.join(', ')}` : undefined}>
                        {template.recipientHint}
                        {cc.length > 0 && <em>참조 {cc.length}명</em>}
                      </p>
                    </div>
                  )}
                  <label>
                    <span>제목</span>
                    {/* 손대기 전에는 왼쪽 칸에 적은 값으로 만든 제목이 그대로 보인다. 고치면 고친 대로 남고, 전부 지우면 다시 만든다 */}
                    <input
                      type="text"
                      className="ms-input min-w-0 flex-1"
                      value={doc.subject ?? rendered?.subject ?? ''}
                      onChange={(e) => onSubject(e.target.value)}
                      placeholder="왼쪽 칸을 채우면 제목이 만들어집니다"
                      title={auto ? '왼쪽 칸에 적은 값으로 만든 제목입니다. 여기서 고치면 고친 대로 남습니다' : '직접 고친 제목입니다. 전부 지우면 다시 왼쪽 칸에서 만듭니다'}
                    />
                  </label>
                  {!auto && (
                    <button type="button" className="ms-today" onClick={onRegenerateSubject} title="직접 고친 제목을 버리고, 왼쪽 칸에 적은 값으로 다시 만듭니다">
                      다시 만들기
                    </button>
                  )}
                </div>
                <div className="min-h-0 flex-1">
                  <HtmlPreview
                    html={rendered?.html ?? ''}
                    zoom={zoom}
                    onScale={setPercent}
                    canvasWidth={EMAIL_CANVAS_WIDTH}
                    emptyHint={error ? `메일을 만들지 못했습니다: ${error}` : '왼쪽 칸을 채우면 보낼 메일이 여기에 나타납니다.'}
                  />
                </div>
              </div>
            </Allotment.Pane>
          </Allotment>
        </main>
      )}
    </div>
  );
}
