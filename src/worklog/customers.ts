/**
 * 작업일지의 고객사 — 모든 고객사의 일지는 한 폴더(고객사 일지 폴더)에 하루 한 파일로 쓰고, 사안 줄의 표지로 고객사를 가른다.
 *
 *   ■ (요청자/채널) 사안             ← 표지 없음 = 기본 고객사의 사안
 *   ■ [고객사] (요청자/채널) 사안    ← 그 고객사의 사안. 대괄호는 등록한 고객사 이름일 때만 표지로 읽는다
 *
 * - 폴더를 고객사마다 나누지 않는 까닭: 같은 날의 일지가 폴더마다 흩어지면 날짜로 보기 어렵다(2026-12-03 사용자 결정).
 * - 구역 머리(`## 고객사`)가 아니라 사안마다 표지를 다는 까닭: 루틴·홈의 [오늘 일지에 기록]·플래너 도구가 모두
 *   파일 끝에 블록을 덧붙인다 — 구역 머리 방식이면 덧붙인 블록이 마지막 구역에 들어가 고객사가 틀어진다.
 * - 고객사가 아닌 폴더(기타 등)의 표지 없는 사안에는 고객사가 없다.
 *
 * 설정(등록한 고객사·기본 고객사·고객사 일지 폴더)은 `사용자 폴더/.template-builder/app.json`에 있다 — 앱 밖의
 * 명령줄·MCP 도구도 같은 값을 읽는다. 앱은 작업일지 설정을 읽을 때마다 여기(applyCustomerSettings)에 넣는다.
 * main(electron)도 읽으므로 상대 경로로만 import한다.
 */
import { customerKey, detectCustomer, knownCustomer, sameCustomer } from '../core/customer';
import { builtinCustomers, setExtraCustomers, site } from '../core/site-config';

export interface CustomerSettings {
  /** 사용자가 등록한 고객사 이름 (앱에 적힌 고객사는 여기에 없다) */
  names: string[];
  /** 기본 고객사 — 표지 없는 사안의 고객사. ''이면 앱에 적힌 첫 고객사 */
  defaultCustomer: string;
  /** 고객사 일지 폴더의 이름. null이면 아직 모른다 — 폴더 이름으로 짐작한다 */
  folder: string | null;
}

export const MAX_CUSTOMER_NAME = 30;
export const MAX_CUSTOMERS = 40;
/** 고객사 일지 폴더에 권하는 이름 */
export const CUSTOMER_FOLDER_NAME = '고객사 작업';

const EMPTY: CustomerSettings = { names: [], defaultCustomer: '', folder: null };

let settings: CustomerSettings = EMPTY;
let version = 0;
const listeners = new Set<() => void>();

/** 등록할 고객사 이름을 다듬는다 — 쓸 수 없으면 까닭을 던진다 */
export function cleanCustomerName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  if (!name) throw new Error('고객사 이름을 입력하세요.');
  if (name.length > MAX_CUSTOMER_NAME) throw new Error(`고객사 이름은 ${MAX_CUSTOMER_NAME}자 이내로 쓰세요.`);
  if (/[[\]()/\\]/.test(name)) throw new Error('고객사 이름에 [ ] ( ) / \\ 는 쓸 수 없습니다 — 사안 줄의 표지·요청자 괄호와 섞입니다.');
  return name;
}

function normalize(raw: unknown): CustomerSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<CustomerSettings>;
  const names: string[] = [];
  for (const x of Array.isArray(r.names) ? r.names : []) {
    try {
      const n = cleanCustomerName(x);
      if (names.length < MAX_CUSTOMERS && !names.some((m) => customerKey(m) === customerKey(n))) names.push(n);
    } catch {
      // 쓸 수 없는 이름은 버린다
    }
  }
  return {
    names,
    defaultCustomer: typeof r.defaultCustomer === 'string' ? r.defaultCustomer.replace(/\s+/g, ' ').trim().slice(0, MAX_CUSTOMER_NAME) : '',
    folder: typeof r.folder === 'string' ? r.folder : null,
  };
}

/**
 * 설정을 넣는다 — 등록한 고객사가 고객사 표기 규칙(customer.ts)에도 들어간다. 바뀐 것이 없으면 아무 일도 하지 않는다.
 * 앱에 적힌 고객사와 같은 이름은 등록 목록에서 빠진다.
 */
export function applyCustomerSettings(raw: unknown): CustomerSettings {
  const next = normalize(raw);
  next.names = setExtraCustomers(next.names);
  if (JSON.stringify(next) === JSON.stringify(settings)) return settings;
  settings = next;
  version++;
  for (const fn of [...listeners]) fn();
  return settings;
}

export function customerSettings(): CustomerSettings {
  return settings;
}

/** 설정이 바뀔 때마다 오르는 수 — 일지를 다시 읽어야 하는 화면이 본다 */
export function customersVersion(): number {
  return version;
}

export function subscribeCustomers(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** 아는 고객사 전부 — 앱에 적힌 것 먼저, 그 뒤에 등록한 순서대로 */
export function customerNames(): string[] {
  return site().customers.map((c) => c.canonical);
}

/** 사용자가 등록해 지울 수 있는 고객사인가 */
export function isRegisteredCustomer(name: string): boolean {
  const k = customerKey(name);
  return !!k && !builtinCustomers().some((c) => c.key === k) && settings.names.some((n) => customerKey(n) === k);
}

/** 기본 고객사 — 표지 없는 사안의 고객사 */
export function defaultCustomer(): string {
  return knownCustomer(settings.defaultCustomer) || customerNames()[0] || '';
}

/** 고객사 일지 폴더가 아닌 것으로 보는 이름 — 기타·사내 등 */
const GENERIC_FOLDER_RE = /^(기타|사내|내부|개인)/;

/**
 * 고객사 일지 폴더 고르기 — 저장해 둔 이름이 아직 있으면 그것, 없으면 이름에 고객사가 든 폴더 → `고객사`가 든 폴더 →
 * 기타·사내가 아닌 첫 폴더(파일이 많은 순으로 받는다). 하나도 없으면 null.
 */
export function resolveCustomerFolder(folders: readonly string[], saved: string | null): string | null {
  if (saved !== null && folders.includes(saved)) return saved;
  return (
    folders.find((f) => !!detectCustomer(f)) ??
    folders.find((f) => f.includes('고객사')) ??
    folders.find((f) => !GENERIC_FOLDER_RE.test(f.trim())) ??
    null
  );
}

/** 그 폴더가 고객사 일지 폴더인가 — 설정에 폴더가 없으면 이름으로 짐작한다 */
export function isCustomerFolder(folder: string): boolean {
  if (settings.folder !== null) return folder === settings.folder;
  return !!detectCustomer(folder) || folder.includes('고객사');
}

/** 그 폴더의 표지 없는 사안의 고객사 — 고객사 일지 폴더면 기본 고객사, 아니면 '' */
export function folderDefaultClient(folder: string): string {
  return isCustomerFolder(folder) ? defaultCustomer() : '';
}

/** 그 고객사의 일을 적을 폴더 — 아는 고객사면 고객사 일지 폴더(고객사마다 폴더를 나누지 않는다), 아니면 null */
export function customerFolderFor(folders: readonly string[], client: string): string | null {
  if (!client || !knownCustomer(client)) return null;
  return folders.find(isCustomerFolder) ?? null;
}

/** 사안의 고객사 — 표지가 있으면 그 고객사, 없으면 폴더의 기본값 */
export function caseClient(folder: string, block: { client?: string }): string {
  return block.client || folderDefaultClient(folder);
}

/**
 * 그 폴더의 사안 줄에 적을 표지 — 아는 고객사이고 폴더의 기본값과 다를 때만 표준 표기, 그 밖에는 ''.
 * 기본 고객사의 사안은 표지 없이 쓴다(`[기본 고객사]`를 손으로 적은 사안도 표지 없는 사안과 같은 사안으로 본다).
 */
export function caseTag(folder: string, client: string | undefined | null): string {
  const known = client ? knownCustomer(client) : '';
  if (!known) return '';
  const base = folderDefaultClient(folder);
  return base && sameCustomer(known, base) ? '' : known;
}

const CASE_HEAD_RE = /^(■(?!■)\s*)(.*)$/;
const TAG_RE = /^\[([^[\]]{1,60})\]\s*/;

/** `■` 줄 머리의 `[…]`가 아는 고객사면 그 표준 표기와 표지의 길이, 아니면 null */
export function leadingTag(header: string): { client: string; length: number } | null {
  const m = TAG_RE.exec(header);
  if (!m) return null;
  const client = knownCustomer(m[1]);
  return client ? { client, length: m[0].length } : null;
}

/** `■` 줄의 고객사 표지를 바꾼다 — tag가 ''이면 뗀다. ■ 줄이 아니면 그대로 */
export function withCaseTag(line: string, tag: string): string {
  const m = CASE_HEAD_RE.exec(line);
  if (!m) return line;
  const had = leadingTag(m[2]);
  const rest = had ? m[2].slice(had.length) : m[2];
  return `■ ${tag ? `[${tag}] ` : ''}${rest}`;
}

/** 블록 글의 모든 `■` 줄에 표지를 단다 — AI가 만든 블록·홈에서 적는 블록에 고객사를 붙일 때 */
export function tagCases(text: string, tag: string): string {
  if (!tag) return text;
  return text
    .split('\n')
    .map((l) => (CASE_HEAD_RE.test(l) ? withCaseTag(l, tag) : l))
    .join('\n');
}

/** 사안 줄 — `■ [표지] (요청자/채널) 사안` */
export function caseHead(o: { tag?: string; source?: string; title: string }): string {
  return `■ ${o.tag ? `[${o.tag}] ` : ''}${o.source ? `(${o.source}) ` : ''}${o.title}`;
}

/** 일지에 든 고객사별 사안 수 — 표지 없는 사안은 폴더의 기본값으로 센다. 고객사 없는 사안은 ''에 */
export function countByClient(folder: string, blocks: ReadonlyArray<{ kind: string; client?: string }>): Map<string, number> {
  const out = new Map<string, number>();
  for (const b of blocks) {
    if (b.kind !== 'case') continue;
    const c = caseClient(folder, b);
    out.set(c, (out.get(c) ?? 0) + 1);
  }
  return out;
}
