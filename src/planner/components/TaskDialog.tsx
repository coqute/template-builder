/**
 * 할 일 추가 — 머리 줄의 [할 일 추가](Ctrl+N)가 여는 창.
 * 전에는 그 단추가 아래 입력칸으로 커서만 옮겨, 눌러도 화면에 아무것도 나오지 않았다(v0.29.1, 사용자 지적).
 * 칸은 할 일을 눌러 펼친 상자와 같다. 플래너 저장소에만 쓴다 — 달력·작업일지는 건드리지 않는다.
 */
import { Segmented } from '../../components/Segmented';
import { useState } from 'react';
import { BTN_GHOST, BTN_SOLID, Modal, SOLID_STYLE } from '../../components/Modal';
import { isoOf, toDate } from '../dates';
import type { TaskDraft } from '../types';

interface Props {
  /** 입력칸에 적어 두고 연 경우 — 그 글과 끝의 M/D에서 읽은 기한으로 시작한다 */
  initial: { title: string; due: string | null };
  busy: boolean;
  onSubmit(draft: TaskDraft): void;
  onClose(): void;
}

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && isoOf(toDate(s)) === s;

/** 입력값 → 저장소에 보낼 모양. 틀리면 안내 문구 */
export function buildTaskDraft(v: { title: string; due: string; client: string; who: string; waiting: boolean; waitingOn: string; note: string }): TaskDraft | string {
  const title = v.title.replace(/\s+/g, ' ').trim();
  if (!title) return '제목을 입력하세요.';
  if (v.due && !isDate(v.due)) return '기한을 날짜로 고르세요.';
  return {
    title,
    due: v.due || null,
    client: v.client.trim(),
    who: v.who.trim(),
    state: v.waiting ? 'waiting' : 'todo',
    waitingOn: v.waiting ? v.waitingOn.trim() : '',
    note: v.note.trim(),
  };
}

export function TaskDialog({ initial, busy, onSubmit, onClose }: Props) {
  const [title, setTitle] = useState(initial.title);
  const [due, setDue] = useState(initial.due ?? '');
  const [client, setClient] = useState('');
  const [who, setWho] = useState('');
  const [waiting, setWaiting] = useState(false);
  const [waitingOn, setWaitingOn] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    if (busy) return;
    const draft = buildTaskDraft({ title, due, client, who, waiting, waitingOn, note });
    if (typeof draft === 'string') {
      setError(draft);
      return;
    }
    onSubmit(draft);
  };
  // 한글을 조합하는 중의 Enter는 글자를 확정하는 키다 — 그때는 넣지 않는다.
  // 기본 동작을 막는 까닭: 저장이 곧바로 끝나면 창이 닫히며 초점이 이 창을 연 [할 일 추가] 단추로 돌아가는데,
  // 같은 Enter의 나머지(keypress)가 그 단추를 눌러 창이 빈 채로 다시 열린다(웹 미리보기에서 봄).
  const onEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    submit();
  };

  return (
    <Modal
      title="할 일 추가"
      testId="task-dialog"
      subtitle="제목만 적어도 됩니다 — 나머지 칸은 나중에 할 일을 눌러 고칠 수 있습니다."
      width={460}
      labelId="hm-taskadd-title"
      onClose={onClose}
      footer={
        <>
          {error && (
            <span className="text-note" style={{ color: 'var(--stamp-red)' }} role="alert">
              {error}
            </span>
          )}
          <span className="flex-1" />
          <button type="button" className={BTN_GHOST} onClick={onClose}>
            취소
          </button>
          <button type="button" className={BTN_SOLID} style={SOLID_STYLE} disabled={busy} onClick={submit}>
            {busy ? '넣는 중…' : '추가'}
          </button>
        </>
      }
    >
      <div className="hm-form">
        <label className="is-wide">
          제목
          <input
            className="hm-in"
            data-testid="task-title"
            value={title}
            autoFocus
            placeholder="무엇을 해야 하는지"
            onChange={(e) => {
              setTitle(e.target.value);
              setError(null);
            }}
            onKeyDown={onEnter}
          />
        </label>
        <label>
          기한 (비우면 기한 없음)
          <input className="hm-in hm-num" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
        {/* 단추 묶음은 label로 감싸지 않는다 — label은 첫 단추의 이름이 되고, 글자를 눌러도 그 단추가 눌린다 */}
        <div className="hm-field">
          상태
          <Segmented
            label="상태"
            wide
            value={waiting ? 'waiting' : 'todo'}
            onChange={(v) => setWaiting(v === 'waiting')}
            options={[
              { value: 'todo', label: '내 차례' },
              { value: 'waiting', label: '기다리는 중', testId: 'task-waiting' },
            ]}
          />
        </div>
        <label>
          고객사·구분
          <input className="hm-in" value={client} onChange={(e) => setClient(e.target.value)} onKeyDown={onEnter} />
        </label>
        <label>
          요청자
          <input className="hm-in" value={who} onChange={(e) => setWho(e.target.value)} onKeyDown={onEnter} />
        </label>
        {waiting && (
          <label className="is-wide">
            기다리는 대상 (선택)
            <input className="hm-in" value={waitingOn} placeholder="누구의 회신을 기다리는지" onChange={(e) => setWaitingOn(e.target.value)} onKeyDown={onEnter} />
          </label>
        )}
        <label className="is-wide">
          메모 (선택)
          <textarea className="hm-in" value={note} rows={2} onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>
    </Modal>
  );
}
