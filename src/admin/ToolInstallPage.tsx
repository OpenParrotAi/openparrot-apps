import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { BackendAction } from '../components/BackendAction';
import { useState } from 'react';
import { Alert, Badge, Button, Card, Checkbox, Group, Stack, Text } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/ipc';
import { errorOf, type ToolRecord } from '../types';
import { AdminPageHeader } from './AdminPage';

interface Preview {
  uploadId: string; name: string; revision: string; signerName: string; signerFingerprint: string;
  isUpdate: boolean; description: string; timeoutMs: number; networkAccess: string;
  runtimeFields: string[]; expiresAt: string;
}

function fileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error ?? new Error(t("Could not read package.")));
    reader.readAsDataURL(file);
  });
}

export function ToolInstallPage() {
  useLocalization();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [acceptExpansion, setAcceptExpansion] = useState(false);
  const existingQuery = useQuery({ queryKey: ['admin', 'tools'], queryFn: api.adminListTools });
  const existing = existingQuery.data?.find((item) => item.name === preview?.name);
  const staged = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error(t("Select a signed ZIP package."));
      if (file.size > 64 * 1024 * 1024) throw new Error(t("The package exceeds 64 MiB."));
      return api.uploadToolPackage(file.name, await fileAsBase64(file)) as Promise<Preview>;
    },
    onSuccess: setPreview,
  });
  const install = useMutation({
    mutationFn: () => api.admin({ operation: 'installToolPackage', body: { uploadId: preview?.uploadId, acceptRightsExpansion: acceptExpansion } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['admin', 'tools'] });
      navigate(`/tools/external/${encodeURIComponent(preview!.name)}/settings`);
    },
  });
  const updating = params.get('update');

  return <Stack gap="lg">
    <AdminPageHeader title={updating ? t("Update {arg0}", { arg0: updating }) : t("Install external tool")} action={<Button component={Link} to="/tools/external" variant="subtle">{t("Back to external tools")}</Button>}/>
    <Card className="glass-panel"><Stack>
      <Text fw={600}>{t("Signed ZIP package")}</Text>
      <input aria-label={t("Signed ZIP package")} type="file" accept=".zip,application/zip" onChange={(event) => { setFile(event.currentTarget.files?.[0] ?? null); setPreview(null); }}/>
      <Group justify="flex-end"><BackendAction><Button disabled={!file} loading={staged.isPending} onClick={() => staged.mutate()}>{t("Verify package")}</Button></BackendAction></Group>
    </Stack></Card>
    {staged.isError && <Alert color="red" title={t("Verification failed")}>{errorOf(staged.error).message}</Alert>}
    {preview && <Card className="glass-panel"><Stack>
      <Group><Text fw={700}>{preview.name}</Text><Badge>{preview.isUpdate ? t("Update") : t("New installation")}</Badge></Group>
      <Text>{preview.description}</Text>
      <Text size="sm">{t("Revision:")} {preview.revision}</Text>
      <Text size="sm">{t("Signer:")} {preview.signerName} ({preview.signerFingerprint})</Text>
      <Text size="sm">{t("Timeout:")} {preview.timeoutMs}  {t("ms · Network:")} {preview.networkAccess}</Text>
      {preview.runtimeFields.length > 0 && <Text size="sm">{t("Runtime settings:")} {preview.runtimeFields.join(', ')}</Text>}
      {existing && <Text size="sm">{t("Currently installed:")} {existing.packageRevision ?? t("Legacy bundle")}{t("; timeout")} {String(existing.definition?.timeoutMs ?? 'unknown')}  {t("ms; network")} {String((existing.definition?.command as ToolRecord['definition'])?.networkAccess ?? 'unknown')}.</Text>}
      {preview.isUpdate && <Checkbox checked={acceptExpansion} onChange={(event) => setAcceptExpansion(event.currentTarget.checked)} label={t("I have reviewed any increased execution rights")}/>}
      <Group justify="flex-end"><BackendAction><Button loading={install.isPending} onClick={() => install.mutate()}>{preview.isUpdate ? t("Install update") : t("Install tool")}</Button></BackendAction></Group>
    </Stack></Card>}
    {install.isError && <Alert color="red" title={t("Installation failed")}>{errorOf(install.error).message}</Alert>}
  </Stack>;
}
