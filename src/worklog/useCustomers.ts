/** 고객사 설정을 보는 화면용 — 설정이 바뀌면 다시 그린다 */
import { useSyncExternalStore } from 'react';
import { customersVersion, subscribeCustomers } from './customers';

/**
 * 고객사 설정이 바뀔 때마다 오르는 수. 일지를 읽은 결과(어느 대괄호가 표지인가)는 설정에 달려 있으므로,
 * 읽은 결과를 기억해 두는 곳(useMemo)은 이 수를 의존값에 넣는다.
 */
export function useCustomersVersion(): number {
  return useSyncExternalStore(subscribeCustomers, customersVersion, customersVersion);
}
