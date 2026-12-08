import { createContext, useContext, type PropsWithChildren, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Group } from '@mantine/core';

interface MobilePageHeaderContextValue {
  active: boolean;
  actionsTarget: HTMLElement | null;
}

const MobilePageHeaderContext = createContext<MobilePageHeaderContextValue | null>(null);

export function MobilePageHeaderScope({
  active,
  actionsTarget,
  children,
}: PropsWithChildren<MobilePageHeaderContextValue>) {
  return (
    <MobilePageHeaderContext.Provider value={{ active, actionsTarget }}>
      {children}
    </MobilePageHeaderContext.Provider>
  );
}

export function useMobilePageHeader() {
  return useContext(MobilePageHeaderContext);
}

export function MobilePageHeaderActions({ children }: { children?: ReactNode }) {
  const mobileHeader = useMobilePageHeader();
  if (!mobileHeader?.active || !mobileHeader.actionsTarget || !children) return null;

  return createPortal(
    <Group className="mobile-page-header-actions" gap="xs" wrap="wrap">
      {children}
    </Group>,
    mobileHeader.actionsTarget,
  );
}
