import { SUPPORTED_CURRENCIES } from '../../shared/currencies';
import { jsonResponse, type Env } from './_lib/types';

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  return jsonResponse({
    googleClientId: env.GOOGLE_CLIENT_ID ?? '',
    serviceAccountEmail: env.GOOGLE_SA_EMAIL ?? '',
    supportedCurrencies: SUPPORTED_CURRENCIES,
  });
};
