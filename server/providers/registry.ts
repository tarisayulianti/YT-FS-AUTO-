import type { ProviderId } from '../../shared/schemas';
import type { ProviderStatus } from '../../shared/api';
import { getEnv, getProviderModelPolicy, providerConnectionSource } from '../config';
import { isConnectableProviderId, isProviderDisabled } from '../providerKeys';
import { claudeLoginProvider, getClaudeLoginStatus, refreshClaudeLoginStatus } from './claudeLogin';
import { cloudflareProvider, isCloudflareConfigured } from './cloudflare';
import { customProvider } from './custom';
import { geminiProvider } from './gemini';
import { mockProvider } from './mock';
import { nousProvider } from './nous';
import { getLastOpenRouterTest, openrouterProvider } from './openrouter';
import type { LLMProvider } from './types';

const PROVIDERS: Record<ProviderId, LLMProvider> = {
  mock: mockProvider,
  gemini: geminiProvider,
  'claude-login': claudeLoginProvider,
  cloudflare: cloudflareProvider,
  openrouter: openrouterProvider,
  nous: nousProvider,
  custom: customProvider,
};

export function getProvider(id: ProviderId): LLMProvider | undefined {
  return PROVIDERS[id];
}

export async function listStatus(): Promise<ProviderStatus[]> {
  await refreshClaudeLoginStatus();
  const env = getEnv();
  return (Object.values(PROVIDERS) as LLMProvider[]).map((provider) => {
    let keyDetected = false;
    if (provider.id === 'mock') keyDetected = true;
    if (provider.id === 'gemini') {
      keyDetected = env.geminiApiKey.length > 0 && env.geminiApiKey !== 'MY_GEMINI_API_KEY';
    }
    if (provider.id === 'openrouter') keyDetected = env.openrouterApiKey.length > 0;
    if (provider.id === 'nous') keyDetected = provider.isAvailable();
    if (provider.id === 'custom') keyDetected = env.customApiKey.length > 0;
    if (provider.id === 'claude-login') {
      keyDetected = getClaudeLoginStatus().state === 'connected';
    }
    if (provider.id === 'cloudflare') keyDetected = isCloudflareConfigured();

    return {
      id: provider.id,
      connectionSource:
        provider.id === 'mock'
          ? 'mock'
          : provider.id === 'claude-login'
            ? getClaudeLoginStatus().state === 'connected'
              ? 'login'
              : 'none'
          : provider.id === 'cloudflare'
            ? isCloudflareConfigured()
              ? 'server'
              : 'none'
          : isConnectableProviderId(provider.id)
            ? providerConnectionSource(provider.id)
            : env.customApiKey.length > 0
              ? 'server'
              : 'none',
      name: provider.name,
      keyDetected,
      available: provider.isAvailable(),
      tested: provider.isTested(),
      ...(provider.id === 'openrouter' && getLastOpenRouterTest()
        ? { lastTest: getLastOpenRouterTest() }
        : {}),
      statusNote:
        isConnectableProviderId(provider.id) && isProviderDisabled(provider.id)
          ? 'Diputus dari app. Kunci server tidak dipakai; klik Sambungkan ulang di layar Koneksi untuk menghidupkannya lagi.'
          : provider.statusNote(),
      capabilities: { ...provider.capabilities },
      modelPolicy: getProviderModelPolicy(provider.id, env),
    };
  });
}
