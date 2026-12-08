import type { ProviderSettingsRecord } from '../types';

export type ProviderModelWarning =
  | { kind: 'unconfigured-provider'; storedProvider: string; storedModel: string }
  | { kind: 'unavailable-model'; storedProvider: string; storedModel: string };

export interface ReconciledProviderModel {
  provider: string;
  model: string;
  warning: ProviderModelWarning | null;
}

const normalized = (value: string | null | undefined) => (value ?? '').trim().toLowerCase();

export function isConfiguredProvider(provider: ProviderSettingsRecord): boolean {
  return Boolean(
    provider.hasApiKey
    || provider.updatedAt
    || provider.enabledModels.some((model) => model.trim())
    || provider.baseUrl?.trim(),
  );
}

export function configuredProviders(providers: ProviderSettingsRecord[]): ProviderSettingsRecord[] {
  return providers.filter(isConfiguredProvider);
}

export function enabledModelsFor(provider: ProviderSettingsRecord | undefined): string[] {
  if (!provider) return [];
  const seen = new Set<string>();
  return provider.enabledModels.map((model) => model.trim()).filter((model) => {
    const key = normalized(model);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function reconcileProviderModel(
  storedProvider: string | null | undefined,
  storedModel: string | null | undefined,
  providers: ProviderSettingsRecord[],
): ReconciledProviderModel {
  const formerProvider = (storedProvider ?? '').trim();
  const formerModel = (storedModel ?? '').trim();
  if (!formerProvider) return { provider: '', model: '', warning: null };

  const provider = configuredProviders(providers).find((candidate) => normalized(candidate.provider) === normalized(formerProvider));
  if (!provider) {
    return {
      provider: '',
      model: '',
      warning: { kind: 'unconfigured-provider', storedProvider: formerProvider, storedModel: formerModel },
    };
  }

  const enabledModel = enabledModelsFor(provider).find((candidate) => normalized(candidate) === normalized(formerModel));
  if (!enabledModel) {
    return {
      provider: provider.provider,
      model: '',
      warning: { kind: 'unavailable-model', storedProvider: formerProvider, storedModel: formerModel },
    };
  }

  return { provider: provider.provider, model: enabledModel, warning: null };
}
