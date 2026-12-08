import { forwardRef, type ComponentPropsWithoutRef, type ElementType, type ReactNode } from 'react';
import { ActionIcon, Tooltip, type ActionIconProps, type TooltipProps } from '@mantine/core';

const PolymorphicActionIcon = ActionIcon as ElementType;

export type IconActionProps = ActionIconProps & Omit<ComponentPropsWithoutRef<'button'>, keyof ActionIconProps> & {
  label: string;
  tooltipLabel?: ReactNode;
  tooltipPosition?: TooltipProps['position'];
  component?: ElementType;
  to?: string;
};

export const IconAction = forwardRef<HTMLButtonElement, IconActionProps>(function IconAction({
  label,
  tooltipLabel,
  tooltipPosition,
  children,
  component,
  disabled,
  loading,
  ...props
}, ref) {
  const action = <PolymorphicActionIcon
    {...props}
    component={component}
    ref={ref}
    aria-label={label}
    data-loading={loading || undefined}
    disabled={disabled}
    loading={loading}
  >{children}</PolymorphicActionIcon>;

  return <Tooltip label={tooltipLabel ?? label} position={tooltipPosition} openDelay={300} events={{ hover: true, focus: true, touch: false }} withArrow>
    <span style={{ display: 'inline-flex' }}>{action}</span>
  </Tooltip>;
});
