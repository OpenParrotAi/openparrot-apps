import { formatDateTime as localizeFormatDateTime } from '../../localization/format';
import { useLocalization } from '../../localization/store';
import { t } from '../../localization/translate';
import { Alert, Button, Group, Loader, Stack, Text, type ActionIconProps, type ButtonProps } from '@mantine/core';
import { IconDeviceFloppy, IconPencil, IconPlus, IconRefresh, IconSearch, IconTrash } from '@tabler/icons-react';
import type { MouseEventHandler, ReactNode } from 'react';
import { errorOf } from '../../types';
import { IconAction } from '../../components/IconAction';

export type ActionKind = 'edit' | 'delete' | 'save' | 'refresh' | 'add' | 'open';
const icon = (action: ActionKind, size = 16) => {
  const Icon = action === 'edit' ? IconPencil : action === 'delete' ? IconTrash : action === 'save' ? IconDeviceFloppy : action === 'refresh' ? IconRefresh : action === 'open' ? IconSearch : IconPlus;
  return <Icon size={size}/>;
};
const variant = (action: ActionKind) => ['delete', 'edit', 'refresh', 'open'].includes(action) ? 'light' : 'filled';

export function ActionButton({ action, children, onClick, hideIcon = false, ...props }: ButtonProps & { action: ActionKind; children: ReactNode; onClick?: MouseEventHandler<HTMLButtonElement>; component?: unknown; to?: string; hideIcon?: boolean }) {
  useLocalization();
  return <Button {...(props as ButtonProps)} color={props.color ?? (action === 'delete' ? 'red' : 'accent')} variant={props.variant ?? variant(action)} leftSection={hideIcon ? undefined : icon(action)} onClick={onClick}>{children}</Button>;
}
export function ActionGlyph({ action, label, ...props }: ActionIconProps & { action: ActionKind; label: string; onClick?: MouseEventHandler<HTMLButtonElement> }) {
  useLocalization();
  return <IconAction {...props} label={label} color={props.color ?? (action === 'delete' ? 'red' : 'accent')} variant={props.variant ?? 'light'}>{icon(action)}</IconAction>;
}
export function SectionHeading({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  useLocalization();
  return <Group justify="space-between" align="start" wrap="wrap"><Stack gap={2}><Text fw={700}>{title}</Text><Text c="dimmed">{description}</Text></Stack>{action}</Group>;
}
export function QueryState({ loading, error, empty, emptyTitle = t("Nothing configured"), emptyMessage }: { loading?: boolean; error?: unknown; empty?: boolean; emptyTitle?: string; emptyMessage?: string }) {
  useLocalization();
  if (loading) return <Group justify="center" py="xl"><Loader/></Group>;
  if (error) return <Alert color="red" title={t("Couldn’t load settings")}>{errorOf(error).message}</Alert>;
  if (empty) return <Alert color="gray" title={emptyTitle}>{emptyMessage ?? t("No records are configured.")}</Alert>;
  return null;
}
export const slugify = (value: string) => value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 128);
export const formatUpdated = (value?: string | null) => {
  if (!value) return t("Not saved yet");
  const date = new Date(value);
  return Number.isNaN(date.getTime()) || date.getUTCFullYear() <= 1 ? t("Not saved yet") : t('Last updated {date}', { date: localizeFormatDateTime(date) });
};
