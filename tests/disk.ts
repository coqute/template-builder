/** 실제 디스크(임시 폴더)를 쓰는 테스트가 함께 쓰는 것 — 시간 한도와 폴더 지우기 */
import { rm } from 'node:fs/promises';
import { vi } from 'vitest';

/**
 * 디스크를 쓰는 테스트는 PC가 바쁠 때(빌드나 다른 테스트가 함께 돌 때) 기본 한도 5초를 넘긴다.
 * 넘기면 멈추지 않은 앞 테스트가 다음 테스트의 폴더에 겹쳐 쓰면서 연달아 깨진다 — 한도를 넉넉히 둔다.
 * (전체 테스트를 네 벌 동시에 돌려서 잰 것: 한 벌에 3~8건이 이렇게 깨졌다, 2026-12-11)
 */
export const allowSlowDisk = (): void => vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

/** 임시 폴더 지우기 — 방금 닫은 파일이 잠깐 잡혀 있어도(Windows) 몇 번 다시 해 본다 */
export const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
