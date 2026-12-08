import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { BackendAction } from '../components/BackendAction';
import { Alert, Box, Button, Group, Modal, Slider, Stack, Text } from '@mantine/core';
import { IconAlertCircle } from '@tabler/icons-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import Cropper, { type Area } from 'react-easy-crop';
import 'react-easy-crop/react-easy-crop.css';
import { api } from '../lib/ipc';
import { errorOf, type MediaBlob } from '../types';

const allowedTypes = new Set(['image/gif', 'image/png', 'image/jpeg']);
const maxBytes = 5 * 1024 * 1024;

function fileFromMedia(blob: MediaBlob) {
  const binary = atob(blob.base64Data);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new File([bytes], blob.fileName || 'avatar', { type: blob.mediaType });
}

export function AgentAvatarDialog({ opened, title, saving, onClose, onSave }: {
  opened: boolean; title: string; saving: boolean; onClose(): void;
  onSave(file: File, crop: { cropX: number; cropY: number; cropSize: number }): void;
}) {
  useLocalization();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [area, setArea] = useState<Area | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [readingDrop, setReadingDrop] = useState(false);

  useEffect(() => {
    if (!file) { setUrl(null); return; }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  useEffect(() => {
    if (!opened) { setFile(null); setError(null); setArea(null); setCrop({ x: 0, y: 0 }); setZoom(1); setDragging(false); setReadingDrop(false); }
  }, [opened]);

  const select = useCallback((next?: File | null) => {
    if (!next) return;
    if (!allowedTypes.has(next.type)) { setError(t("Choose a GIF, PNG, or JPEG image.")); setFile(null); return; }
    if (next.size > maxBytes) { setError(t("Choose an image smaller than 5 MB.")); setFile(null); return; }
    setError(null); setFile(next); setArea(null); setCrop({ x: 0, y: 0 }); setZoom(1);
  }, []);

  useEffect(() => {
    if (!opened || !('__TAURI_INTERNALS__' in window)) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void import('@tauri-apps/api/webview')
      .then(({ getCurrentWebview }) => getCurrentWebview().onDragDropEvent(async (event) => {
        if (disposed) return;
        if (event.payload.type === 'enter' || event.payload.type === 'over') {
          setDragging(true);
          return;
        }
        setDragging(false);
        if (event.payload.type !== 'drop') return;
        const path = event.payload.paths[0];
        if (!path) return;
        setReadingDrop(true);
        setError(null);
        try {
          const blob = await api.readDroppedAvatarImage(path);
          if (!disposed) select(fileFromMedia(blob));
        } catch (reason) {
          if (!disposed) { setFile(null); setError(errorOf(reason).message); }
        } finally {
          if (!disposed) setReadingDrop(false);
        }
      }))
      .then((cleanup) => {
        if (disposed) cleanup();
        else unlisten = cleanup;
      })
      .catch(() => undefined);
    return () => { disposed = true; unlisten?.(); };
  }, [opened, select]);

  return <Modal opened={opened} onClose={onClose} title={title} size="lg" centered>
    <Stack>
      <input ref={inputRef} type="file" accept="image/gif,image/png,image/jpeg" hidden onChange={(event) => { select(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }}/>
      <Box className={`admin-drop-zone${dragging ? ' is-dragging' : ''}`} role="button" tabIndex={0} aria-label={t("Choose or drop an avatar image")} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') inputRef.current?.click(); }} onClick={() => inputRef.current?.click()} onDragEnter={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDrop={(event) => { event.preventDefault(); setDragging(false); select(event.dataTransfer.files?.[0]); }}>
        <Text fw={600}>{readingDrop ? t("Reading image…") : dragging ? t("Drop image here") : t("Drop an image or choose a file")}</Text><Text size="sm" c="dimmed">{t("GIF, PNG, or JPEG, up to 5 MB.")}</Text><Text size="sm" c="dimmed">{t("Animated images are saved as a still image of the first frame.")}</Text>
      </Box>
      {error && <Alert color="red" icon={<IconAlertCircle size={18}/>} title={t("Image not accepted")}>{error}</Alert>}
      {url && <Stack><Box className="agent-avatar-crop"><Cropper image={url} crop={crop} zoom={zoom} aspect={1} showGrid onCropChange={setCrop} onZoomChange={setZoom} onCropComplete={(_visible, pixels) => setArea(pixels)}/></Box>
        <Group justify="space-between"><Text size="sm" fw={600}>{t("Zoom")}</Text><Slider w="60%" min={1} max={3} step={0.05} value={zoom} onChange={setZoom} label={null} aria-label={t("Avatar zoom")}/></Group></Stack>}
      <Group justify="flex-end"><Button variant="subtle" onClick={onClose}>{t("Cancel")}</Button><BackendAction><Button loading={saving} disabled={readingDrop || !file || !area || Boolean(error)} onClick={() => {
        if (!file || !area) return;
        onSave(file, { cropX: area.x, cropY: area.y, cropSize: Math.max(1, Math.min(area.width, area.height)) });
      }}>{t("Save avatar")}</Button></BackendAction></Group>
    </Stack>
  </Modal>;
}
