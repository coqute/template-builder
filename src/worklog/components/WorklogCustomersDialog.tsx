import { useState } from 'react';
import { sameCustomer } from '@core/index';
import type { WorklogCustomersRequest } from '../../../electron/worklog-types';
import { BTN_GHOST, BTN_SOLID, INPUT, Modal, SOLID_STYLE } from '../../components/Modal';
import { cleanCustomerName, customerNames, customerSettings, CUSTOMER_FOLDER_NAME, defaultCustomer, isRegisteredCustomer, MAX_CUSTOMER_NAME } from '../customers';
import { useCustomersVersion } from '../useCustomers';

interface Props {
  /** 고객사 → 일지에 든 사안 수 */
  counts: ReadonlyMap<string, number>;
  /** 고객사 일지 폴더 — 아직 없으면 null */
  folder: string | null;
  onSave: (req: WorklogCustomersRequest) => Promise<boolean>;
  onRenameFolder: (from: string, to: string) => Promise<boolean>;
  onClose: () => void;
}

/**
 * 고객사 — 등록·기본 고객사·고객사 일지 폴더의 이름.
 * 모든 고객사의 일지는 한 폴더에 하루 한 파일로 쓰고, 사안 줄의 표지 `■ [고객사] …`로 고객사를 가른다(기본 고객사는 표지 없이).
 */
export function WorklogCustomersDialog({ counts, folder, onSave, onRenameFolder, onClose }: Props) {
  useCustomersVersion(); // 저장하면 목록을 다시 그린다
  const names = customerNames();
  const base = defaultCustomer();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** 지우기를 한 번 누른 고객사 — 사안이 있으면 한 번 더 눌러야 지운다 */
  const [confirming, setConfirming] = useState<string | null>(null);
  const [folderName, setFolderName] = useState(folder && folder !== CUSTOMER_FOLDER_NAME ? CUSTOMER_FOLDER_NAME : '');

  const run = async (fn: () => Promise<boolean>): Promise<boolean> => {
    setBusy(true);
    const ok = await fn();
    setBusy(false);
    return ok;
  };

  const add = async () => {
    let clean: string;
    try {
      clean = cleanCustomerName(name);
    } catch (err) {
      setError(err instanceof Error ? err.message : '쓸 수 없는 이름입니다.');
      return;
    }
    const same = names.find((n) => sameCustomer(n, clean));
    if (same) {
      setError(`이미 있는 고객사입니다: ${same}`);
      return;
    }
    setError(null);
    if (await run(() => onSave({ names: [...customerSettings().names, clean] }))) setName('');
  };

  const remove = async (target: string) => {
    if ((counts.get(target) ?? 0) > 0 && confirming !== target) {
      setConfirming(target);
      return;
    }
    setConfirming(null);
    await run(() => onSave({ names: customerSettings().names.filter((n) => !sameCustomer(n, target)) }));
  };

  const rename = async () => {
    if (!folder || !folderName.trim()) return;
    if (await run(() => onRenameFolder(folder, folderName))) setFolderName('');
  };

  return (
    <Modal
      title="고객사"
      subtitle="모든 고객사의 일지를 한 폴더에 하루 한 파일로 쓰고, 사안 줄의 표지로 고객사를 가릅니다."
      onClose={onClose}
      width={600}
      labelId="wl-customers-title"
      footer={
        <>
          <span className="min-w-0 flex-1 text-[11px] text-fg-muted">바꾼 것은 바로 저장됩니다.</span>
          <button type="button" className={BTN_GHOST} onClick={onClose}>
            닫기
          </button>
        </>
      }
    >
      <div className="space-y-4 text-[12.5px]">
        <section aria-label="고객사 목록">
          <ul className="divide-y divide-rule-thin rounded-sharp border border-rule">
            {names.map((n) => {
              const isBase = n === base;
              const count = counts.get(n) ?? 0;
              const mine = isRegisteredCustomer(n);
              return (
                <li key={n} className="flex items-center gap-2 px-2.5 py-1.5">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                    <input
                      type="radio"
                      name="wl-default-customer"
                      checked={isBase}
                      disabled={busy}
                      onChange={() => void run(() => onSave({ defaultCustomer: n }))}
                      aria-label={`${n} — 기본 고객사로`}
                    />
                    <span className="min-w-0 truncate font-semibold text-fg">{n}</span>
                    {isBase && <span className="shrink-0 rounded-sharp border border-fg px-1 text-[10px] leading-tight text-fg">기본</span>}
                  </label>
                  <span className="shrink-0 text-[11px] tabular-nums text-fg-muted">사안 {count}건</span>
                  {mine ? (
                    <button type="button" className="shrink-0 rounded-sharp border border-rule px-1.5 py-0.5 text-[11px] text-fg-soft hover:border-fg hover:text-fg disabled:opacity-40" disabled={busy} onClick={() => void remove(n)}>
                      {confirming === n ? '한 번 더 눌러 지우기' : '지우기'}
                    </button>
                  ) : (
                    <span className="shrink-0 text-[10.5px] text-fg-muted" title="앱에 들어 있는 고객사는 지울 수 없습니다">
                      기본 제공
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {confirming && (
            <p className="mt-1 text-[11px]" style={{ color: 'var(--stamp-amber)' }} role="status">
              '{confirming}'를 지우면 일지의 ■ [{confirming}] 사안 {counts.get(confirming) ?? 0}건이 고객사 표지가 아니라 사안 글로 읽힙니다(일지 파일은 그대로입니다).
            </p>
          )}
          <form
            className="mt-2 flex items-start gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void add();
            }}
          >
            <label className="min-w-0 flex-1">
              <span className="sr-only">새 고객사 이름</span>
              <input
                autoFocus
                value={name}
                maxLength={MAX_CUSTOMER_NAME}
                onChange={(e) => {
                  setName(e.target.value);
                  setError(null);
                }}
                placeholder="새 고객사 이름"
                aria-label="새 고객사 이름"
                className={INPUT}
              />
            </label>
            <button type="submit" className={BTN_SOLID} style={SOLID_STYLE} disabled={busy || !name.trim()}>
              추가
            </button>
          </form>
          {error && (
            <p className="mt-1 text-[11px]" style={{ color: 'var(--stamp-red)' }} role="alert">
              {error}
            </p>
          )}
          <div className="mt-2 rounded-sharp border border-rule bg-bg-sunken px-2.5 py-2 text-[11.5px] leading-relaxed text-fg-soft">
            <p>
              <span className="font-mono text-fg">■ (요청자/채널) 사안</span> — 표지 없는 사안은 기본 고객사({base || '없음'})의 사안입니다.
            </p>
            <p>
              <span className="font-mono text-fg">■ [고객사] (요청자/채널) 사안</span> — 다른 고객사의 사안. 편집기 머리 줄의 [고객사]에서 고르거나, <span className="font-mono">■ [</span>를 치면 이름이 나옵니다.
            </p>
          </div>
        </section>

        <section aria-label="고객사 일지 폴더">
          <h3 className="mb-1 font-semibold text-fg">고객사 일지 폴더</h3>
          {folder === null ? (
            <p className="text-fg-muted">아직 일지 폴더가 없습니다 — 일지를 만들면 여기에 나옵니다.</p>
          ) : (
            <>
              <p className="text-fg-soft">
                지금 이름: <span className="font-semibold text-fg">{folder || '(작업일지 폴더 자체)'}</span>
              </p>
              {folder !== '' && (
                <form
                  className="mt-1.5 flex items-start gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void rename();
                  }}
                >
                  <input value={folderName} onChange={(e) => setFolderName(e.target.value)} placeholder={`새 폴더 이름 (예: ${CUSTOMER_FOLDER_NAME})`} aria-label="새 폴더 이름" className={INPUT} />
                  <button type="submit" className={`${BTN_GHOST} shrink-0`} disabled={busy || !folderName.trim() || folderName.trim() === folder}>
                    이름 바꾸기
                  </button>
                </form>
              )}
              <p className="mt-1 text-[11px] leading-relaxed text-fg-muted">
                이름을 바꾸면 홈의 할 일·일정이 가리키는 폴더, 저장 전 보관본, 주간보고 가져오기의 폴더 설정을 함께 옮깁니다. 작업일지 루틴을 쓰면 루틴이 아는 폴더 이름과 같아야 합니다.
              </p>
            </>
          )}
        </section>
      </div>
    </Modal>
  );
}
