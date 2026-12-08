import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { BackendAction } from '../components/BackendAction';
import { useState } from 'react';
import { Alert, Badge, Button, Card, Group, Stack, Table, TextInput, Textarea } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useConfirmation } from '../components/ConfirmationProvider';
import { api } from '../lib/ipc';
import { errorOf } from '../types';
import { AdminPageHeader } from './AdminPage';

interface Signer { fingerprint: string; name: string; notBefore: string; notAfter: string; revoked: boolean }

export function ToolSignersPage() {
  useLocalization();
  const queryClient = useQueryClient();
  const confirm = useConfirmation();
  const [name, setName] = useState('');
  const [certificatePem, setCertificatePem] = useState('');
  const [renderedAt] = useState(() => Date.now());
  const query = useQuery({ queryKey: ['admin', 'tool-signers'], queryFn: () => api.admin({ operation: 'listToolSigners' }) as Promise<Signer[]> });
  const add = useMutation({
    mutationFn: () => api.admin({ operation: 'addToolSigner', body: { name, certificatePem } }),
    onSuccess: async () => { setName(''); setCertificatePem(''); await queryClient.invalidateQueries({ queryKey: ['admin', 'tool-signers'] }); },
  });
  const revoke = useMutation({
    mutationFn: (fingerprint: string) => api.admin({ operation: 'revokeToolSigner', id: fingerprint }),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ['admin', 'tool-signers'] }); await queryClient.invalidateQueries({ queryKey: ['admin', 'tools'] }); },
  });
  return <Stack gap="lg">
    <AdminPageHeader title={t("Tool signers")} action={<Button component={Link} to="/tools/external" variant="subtle">{t("Back to external tools")}</Button>}/>
    {query.isError && <Alert color="red">{errorOf(query.error).message}</Alert>}
    <Card className="glass-panel"><Table><Table.Thead><Table.Tr><Table.Th>{t("Publisher")}</Table.Th><Table.Th>{t("Fingerprint")}</Table.Th><Table.Th>{t("Valid until")}</Table.Th><Table.Th>{t("Status")}</Table.Th><Table.Th/></Table.Tr></Table.Thead>
      <Table.Tbody>{query.data?.map((signer) => { const expired = Date.parse(signer.notBefore) > renderedAt || Date.parse(signer.notAfter) <= renderedAt; return <Table.Tr key={signer.fingerprint}><Table.Td>{signer.name}</Table.Td><Table.Td>{signer.fingerprint}</Table.Td><Table.Td>{signer.notAfter}</Table.Td><Table.Td><Badge color={signer.revoked || expired ? 'red' : 'teal'}>{signer.revoked ? t("Revoked") : expired ? t("Expired or not yet valid") : t("Trusted")}</Badge></Table.Td><Table.Td>{!signer.revoked && <BackendAction><Button color="red" variant="light" loading={revoke.isPending} onClick={async () => { if (await confirm({ get title() { return t("Revoke signer?"); }, message: t("New executions of tools signed by {arg0} will be blocked.", { arg0: signer.name }), get confirmLabel() { return t("Revoke"); } })) revoke.mutate(signer.fingerprint); }}>{t("Revoke")}</Button></BackendAction>}</Table.Td></Table.Tr>; })}</Table.Tbody>
    </Table></Card>
    <Card className="glass-panel"><Stack><TextInput label={t("Publisher name")} value={name} onChange={(event) => setName(event.currentTarget.value)}/><Textarea label={t("Public certificate (PEM)")} minRows={6} value={certificatePem} onChange={(event) => setCertificatePem(event.currentTarget.value)}/><Group justify="flex-end"><BackendAction><Button disabled={!name.trim() || !certificatePem.trim()} loading={add.isPending} onClick={() => add.mutate()}>{t("Trust signer")}</Button></BackendAction></Group></Stack></Card>
    {(add.isError || revoke.isError) && <Alert color="red">{errorOf(add.error ?? revoke.error).message}</Alert>}
  </Stack>;
}
