import { describe, expect, it } from 'vitest';
import { configuredProviders, enabledModelsFor, reconcileProviderModel } from '../admin/agentProviderSelection';
import type { ProviderSettingsRecord } from '../types';

const providers: ProviderSettingsRecord[] = [
  { provider: 'OpenAI', hasApiKey: false, availableModels: ['gpt-5.4-mini'], enabledModels: [], baseUrl: null, updatedAt: null },
  { provider: 'OpenRouter', hasApiKey: true, availableModels: ['catalog-only'], enabledModels: ['enabled-one', ' enabled-two ', 'ENABLED-ONE'] },
  { provider: 'Custom', hasApiKey: false, availableModels: [], enabledModels: [], baseUrl: 'https://models.example.test', updatedAt: null },
];

describe('agent provider and model reconciliation', () => {
  it('only considers explicitly configured provider profiles', () => {
    expect(configuredProviders(providers).map((provider) => provider.provider)).toEqual(['OpenRouter', 'Custom']);
  });

  it('exposes only normalized enabled models and never catalog-only models', () => {
    expect(enabledModelsFor(providers[1])).toEqual(['enabled-one', 'enabled-two']);
  });

  it('hydrates a configured provider and enabled stored model canonically', () => {
    expect(reconcileProviderModel('openrouter', 'ENABLED-TWO', providers)).toEqual({
      provider: 'OpenRouter', model: 'enabled-two', warning: null,
    });
  });

  it('clears an unconfigured provider and retains its former values only in warning metadata', () => {
    expect(reconcileProviderModel('OpenAI', 'gpt-5.4-mini', providers)).toEqual({
      provider: '', model: '', warning: { kind: 'unconfigured-provider', storedProvider: 'OpenAI', storedModel: 'gpt-5.4-mini' },
    });
  });

  it('keeps a configured provider but clears a stored model that is not enabled', () => {
    expect(reconcileProviderModel('OpenRouter', 'catalog-only', providers)).toEqual({
      provider: 'OpenRouter', model: '', warning: { kind: 'unavailable-model', storedProvider: 'OpenRouter', storedModel: 'catalog-only' },
    });
  });
});
