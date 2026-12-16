import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  IconButton,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { CloseRounded, CloudUploadRounded, DnsRounded } from '@mui/icons-material';

import {
  useAASRemote,
  type PushReport,
  type RemoteAuth,
  type StudioServerDefaults,
} from '@/hooks/useAASRemote';
import type { IDTAEnvironment } from '@/utils/aas-builder';

// "git push" of AAS Studio: publishes the current model to a live IDTA Part 2
// server — by default the AAS Studio Server of this deployment — through the
// aas-studio-api proxy (/v1/aas-remote/push).

const LAST_TARGET_KEY = 'aasStudio.publishTarget';

type AuthType = 'none' | 'bearer' | 'basic';

interface PublishServerDialogProps {
  open: boolean;
  onClose: () => void;
  /** Built lazily so the dialog always publishes the current editor state. */
  buildEnvironment: () => IDTAEnvironment;
}

export default function PublishServerDialog({ open, onClose, buildEnvironment }: PublishServerDialogProps) {
  const { t } = useTranslation();
  const { defaults, push } = useAASRemote();

  const [studio, setStudio] = useState<StudioServerDefaults | null>(null);
  const [baseUrl, setBaseUrl] = useState('');
  const [authType, setAuthType] = useState<AuthType>('none');
  const [token, setToken] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [preserveValues, setPreserveValues] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [report, setReport] = useState<PushReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setReport(null);
    setError(null);
    let cancelled = false;
    defaults().then(res => {
      if (cancelled) return;
      const s = res.statusCode === 200 ? res.data?.studioServer ?? null : null;
      setStudio(s);
      setBaseUrl(prev => prev || localStorage.getItem(LAST_TARGET_KEY) || s?.baseUrl || '');
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const env = open ? buildEnvironment() : null;
  const shell = env?.assetAdministrationShells?.[0];
  const submodelCount = env?.submodels?.length ?? 0;
  const isStudioTarget = Boolean(studio && baseUrl.trim() === studio.baseUrl);

  const buildAuth = (): RemoteAuth => {
    if (authType === 'bearer') return { type: 'bearer', token };
    if (authType === 'basic') return { type: 'basic', username, password };
    return { type: 'none' };
  };

  const handlePublish = async () => {
    const target = baseUrl.trim();
    if (!target || !env) return;
    setPublishing(true);
    setError(null);
    setReport(null);
    try {
      const res = await push(target, buildEnvironment(), buildAuth(), preserveValues);
      // 200/207 → report in data; 502 → nothing published, report in data.data
      const body = res.statusCode === 502
        ? (res.data as unknown as { data?: PushReport } | null)?.data ?? null
        : res.data;
      if (body && Array.isArray(body.failed)) {
        setReport(body);
        localStorage.setItem(LAST_TARGET_KEY, target);
      } else {
        setError(res.message || t('publish.errPublish'));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('publish.errPublish'));
    } finally {
      setPublishing(false);
    }
  };

  const okCount = report ? report.created.length + report.updated.length : 0;

  return (
    <Dialog open={open} onClose={publishing ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
        <CloudUploadRounded color="primary" />
        <Box>
          <Typography variant="subtitle1" fontWeight={700} lineHeight={1.2}>
            {t('publish.title')}
          </Typography>
          <Typography variant="caption" color="text.disabled" fontFamily="monospace">
            {t('publish.subtitle')}
          </Typography>
        </Box>
        <Box flexGrow={1} />
        <IconButton size="small" onClick={onClose} disabled={publishing}>
          <CloseRounded fontSize="small" />
        </IconButton>
      </DialogTitle>

      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <Box sx={{ px: 2, py: 1.5, borderRadius: 2, bgcolor: 'action.hover', border: '1px solid', borderColor: 'divider' }}>
          <Typography variant="body2" fontWeight={700}>
            {t('publish.summary', { shell: shell?.idShort || '—', count: submodelCount })}
          </Typography>
          <Typography variant="caption" color="text.secondary" fontFamily="monospace" noWrap component="div">
            {shell?.id}
          </Typography>
        </Box>

        <Stack direction="row" spacing={1} alignItems="flex-start">
          <TextField
            label={t('publish.targetLabel')}
            size="small"
            fullWidth
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="http://localhost:8081"
            helperText={isStudioTarget ? t('publish.studioServerHint', { url: studio?.publicUrl }) : ' '}
            slotProps={{ input: { sx: { fontFamily: 'monospace', fontSize: 12 } } }}
          />
          {studio && !isStudioTarget && (
            <Button size="small" variant="outlined" startIcon={<DnsRounded />} sx={{ flexShrink: 0, mt: 0.25 }}
              onClick={() => setBaseUrl(studio.baseUrl)}>
              {t('publish.useStudioServer')}
            </Button>
          )}
        </Stack>

        {!isStudioTarget && (
          <Stack direction="row" spacing={1.5}>
            <FormControl size="small" sx={{ minWidth: 140 }}>
              <InputLabel>{t('gatewayConnect.authLabel')}</InputLabel>
              <Select label={t('gatewayConnect.authLabel')} value={authType}
                onChange={(e) => setAuthType(e.target.value as AuthType)}>
                <MenuItem value="none">{t('gatewayConnect.authNone')}</MenuItem>
                <MenuItem value="bearer">{t('gatewayConnect.authBearer')}</MenuItem>
                <MenuItem value="basic">{t('gatewayConnect.authBasic')}</MenuItem>
              </Select>
            </FormControl>
            {authType === 'bearer' && (
              <TextField label={t('gatewayConnect.tokenLabel')} size="small" fullWidth type="password"
                value={token} onChange={(e) => setToken(e.target.value)} />
            )}
            {authType === 'basic' && (
              <>
                <TextField label={t('gatewayConnect.usernameLabel')} size="small" fullWidth
                  value={username} onChange={(e) => setUsername(e.target.value)} />
                <TextField label={t('gatewayConnect.passwordLabel')} size="small" fullWidth type="password"
                  value={password} onChange={(e) => setPassword(e.target.value)} />
              </>
            )}
          </Stack>
        )}

        <Box>
          <FormControlLabel
            control={<Switch checked={preserveValues} onChange={(e) => setPreserveValues(e.target.checked)} />}
            label={<Typography variant="body2">{t('publish.preserveValues')}</Typography>}
          />
          <Typography variant="caption" color="text.secondary" component="div" sx={{ ml: 6 }}>
            {preserveValues ? t('publish.preserveValuesHint') : t('publish.overwriteValuesHint')}
          </Typography>
        </Box>

        {error && <Alert severity="error">{error}</Alert>}

        {report && (
          <Alert severity={report.failed.length === 0 ? 'success' : okCount ? 'warning' : 'error'}>
            <Typography variant="body2" fontWeight={700}>
              {report.failed.length === 0
                ? t('publish.resultOk', { created: report.created.length, updated: report.updated.length })
                : okCount
                  ? t('publish.resultPartial', { failed: report.failed.length })
                  : t('publish.resultFailed')}
            </Typography>
            {preserveValues && report.valuesPreserved > 0 && (
              <Typography variant="caption" component="div">
                {t('publish.valuesKept', { count: report.valuesPreserved })}
              </Typography>
            )}
            {report.failed.map(f => (
              <Typography key={`${f.kind}-${f.id}`} variant="caption" component="div" fontFamily="monospace">
                {f.kind} {f.idShort || f.id}: {f.message}
              </Typography>
            ))}
          </Alert>
        )}
      </DialogContent>

      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} variant="outlined" size="small" disabled={publishing}>
          {report ? t('publish.close') : t('common.buttons.cancel')}
        </Button>
        <Button
          onClick={handlePublish}
          variant="contained"
          size="small"
          disabled={!baseUrl.trim() || !shell || publishing}
          startIcon={publishing ? <CircularProgress size={14} color="inherit" /> : <CloudUploadRounded />}
        >
          {publishing ? t('publish.publishing') : t('publish.publish')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
