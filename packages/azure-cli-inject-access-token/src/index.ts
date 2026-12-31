#!/bin/node

/// <reference types="node" />

import { Command } from 'commander';
import { decodeJwt, type JWTPayload } from 'jose';
import { readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const AZURE_CONFIG_DIR = process.env['AZURE_CONFIG_DIR'] || join(homedir(), '.azure');
const AZURE_PROFILE_PATH = join(AZURE_CONFIG_DIR, 'azureProfile.json');
const MSAL_TOKEN_CACHE_PATH = join(AZURE_CONFIG_DIR, 'msal_token_cache.json');

const {
  accessToken: ACCESS_TOKEN,
  environment: ENVIRONMENT,
  subscription: SUBSCRIPTION_ID
} = new Command()
  .requiredOption('-t, --access-token <token>', 'access token to inject')
  .option(
    '-e, --environment <url>',
    'environment name (default = "login.microsoftonline.com")',
    'login.microsoftonline.com'
  )
  .requiredOption('-s, --subscription <id>', 'subscription ID')
  .parse()
  .opts<{ accessToken: string; environment: string; subscription: string }>();

const AZ_CLI_CLIENT_ID = '04b07795-8ddb-461a-bbee-02f9e1bf7b46';

const OUR_ACCOUNT_SOURCE = 'urn:ietf:params:oauth:grant-type:device_code';
const OUR_AUTHORITY_TYPE = 'MSSTS';

type OurAccountSource = typeof OUR_ACCOUNT_SOURCE;
type OurAuthorityType = typeof OUR_AUTHORITY_TYPE;

type OurMSALTokenCacheAccount = MSALTokenCacheAccount & {
  authority_type: OurAuthorityType;
  account_source: OurAccountSource;
};

type MSALTokenCacheAccount = {
  /** Should be `${uid}.${utid}`. */
  home_account_id: string;
  /** Should be `'login.microsoftonline.com'`. */
  environment: string;
  /** Tenant ID. Should be equivalent of JWT "tid" or `'organizations'` (because Python doesn't need it). */
  realm: string;
  /** Random Base64-like string, could be equivalent of JWT "sub". */
  local_account_id: string;
  /** Should be equivalent of JWT "email". */
  username: string;
  /** Should be `'MSSTS'`. */
  authority_type: string;
  /** Should be `'urn:ietf:params:oauth:grant-type:device_code'`. */
  account_source: string;
};

type OurMSALTokenCacheAccessToken = MSALTokenCacheAccessToken & {
  credential_type: 'AccessToken';
  token_type: 'Bearer';
};

type MSALTokenCacheAccessToken = {
  /** Should be `'AccessToken'`. */
  credential_type: string;
  /** Secret access token. */
  secret: string;
  /** Should be `${token.uid}.${token.utid}`. User ID (in that tenant) and user tenant ID. */
  home_account_id: string;
  /**
   * Should be `'login.microsoftonline.com'`.
   *
   * @see https://learn.microsoft.com/en-us/entra/identity-platform/authentication-national-cloud#microsoft-entra-authentication-endpoints
   */
  environment: string;
  /** Should be equivalent of JWT "appid". */
  client_id: string;
  /**
   * Should be `${token.aud}/.default ${token.aud}/${token.scp}`. If no `scp`, the second part is omitted.
   *
   * Note: trailing slash is NOT removed intentionally. `https://management.core.windows.net//.default` is correct.
   */
  target: string;
  /** Tenant ID. Should be equivalent of JWT "tid" or `'organizations'` (because Python doesn't need it). */
  realm: string;
  /** Should be `'Bearer'`. */
  token_type: string;
  cached_at: `${number}`;
  /** Should be equivalent of JWT "exp" field in string. */
  expires_on: `${number}`;
  /** Should be equivalent of JWT "exp" field in string. */
  extended_expires_on: `${number}`;
};

// ${token.uid}.${token.utid}-login.microsoftonline.com-${token.appid}-${token.tid}-${token.aud}/.default ${token.aud}/${token.scp}
type MSALTokenCacheAccessTokenKey = `${string}-${string}-accesstoken-${string}-${string}-${string}`;

// ${token.uid}.${token.utid}-login.microsoftonline.com-${token.tid}
type MSALTokenCacheAccountKey = `${string}-${string}-${string}`;

type MSALTokenCache = {
  AccessToken?: {
    [key: MSALTokenCacheAccessTokenKey]: MSALTokenCacheAccessToken;
  };
  Account?: {
    [key: MSALTokenCacheAccountKey]: MSALTokenCacheAccount;
  };
};

type OurAzureProfileSubscription = AzureProfileSubscription & {
  state: 'Enabled';
  environmentName: 'AzureCloud';
};

type AzureProfileSubscription = {
  /** Subscription ID. */
  id: string;
  /** Name of the subscription. */
  name: string;
  state: string;
  /** Should be `'AzureCloud'`. */
  environmentName: string;
  tenantId: string;
  user: {
    /** Must match msal_token_cache.json/Account{}/username */
    name: string;
    type: 'servicePrincipal' | 'user';
  };
  isDefault: boolean;
};

type AzureProfile = {
  installationId: string;
  subscriptions?: AzureProfileSubscription[];
};

// TODO: Remove fields that we don't use and not in standard JWT.
type AzureJWTPayload = JWTPayload & {
  /** Client ID. */
  appid: string;
  email?: string;
  emails?: string[];
  /** Object ID */
  oid?: string;
  preferred_username?: string;
  /** Scope */
  scp?: string;
  /** Tenant ID */
  tid?: string;
  /** User ID */
  uid?: string;
  unique_name?: string;
  upn?: string;
  /** User tenant ID */
  utid?: string;
};

const jwt = decodeJwt(ACCESS_TOKEN) as AzureJWTPayload;

if (typeof jwt.appid !== 'string' || !jwt.appid) {
  throw new TypeError('Access token must have "appid" field');
} else if (typeof jwt.exp !== 'number' || jwt.exp <= 0 || jwt.exp % 1) {
  throw new TypeError('Access token must have valid "exp" field, must be an integer');
}

let tokenCache: MSALTokenCache = {};

try {
  tokenCache = JSON.parse((await readFile(MSAL_TOKEN_CACHE_PATH, 'utf8')).replace(/^\uFEFF/u, ''));
} catch {
  tokenCache = {};
}

const accountMap = new Map(Object.entries(tokenCache['Account'] ?? {}));
const accessTokenMap = new Map(Object.entries(tokenCache['AccessToken'] ?? {}));

function getRealmFromToken(token: AzureJWTPayload): string {
  if (token.utid) {
    return token.utid;
  } else if (token.tid) {
    return token.tid;
  }

  throw new Error('The token must have either "utid" or "tid"');
}

function getUsernameFromToken(token: AzureJWTPayload): string {
  return (
    token.preferred_username ?? // v2 access tokens
    token.upn ?? // v1 access tokens (work/school accounts)
    token.unique_name ?? // v1 fallback (e.g. guest/MSA)
    (Array.isArray(token.emails) ? token.emails[0] : undefined) ??
    token.email ??
    token.appid ??
    ''
  );
}

function getHomeAccountIdFromToken(token: AzureJWTPayload): string {
  if (token.uid && token.utid) {
    return `${token.uid}.${token.utid}`;
  } else if (token.sub) {
    return token.sub;
  }

  throw new Error('The token must have either "uid" and "utid", or "sub"');
}

function getLocalAccountIdFromToken(token: AzureJWTPayload): string {
  if (token.uid) {
    return token.uid;
  } else if (token.oid) {
    return token.oid;
  } else if (token.sub) {
    return token.sub;
  }

  throw new Error('The token must have either "uid", "oid", or "sub"');
}

/**
 * Generate key for MSALTokenCache.Account map.
 *
 * Note: this is best-effort. The token may not contains the `uid` and `utid` properties, which are needed to construct the key perfectly.
 */
function generateAccountKey(token: AzureJWTPayload, homeAccountId: string): MSALTokenCacheAccountKey {
  return `${homeAccountId}-${ENVIRONMENT}-${getRealmFromToken(token)}`;
}

/**
 * Generate key for MSALTokenCache.AccessToken map.
 *
 * Note: this is best-effort. The token may not contains the `uid` and `utid` properties, which are needed to construct the key perfectly.
 */
function generateAccessTokenKey(token: AzureJWTPayload, homeAccountId: string): MSALTokenCacheAccessTokenKey {
  return `${homeAccountId}-${ENVIRONMENT}-accesstoken-${AZ_CLI_CLIENT_ID}-${getRealmFromToken(token)}-${getAccessTokenTarget(token)}`;
}

function getAccessTokenTarget(token: AzureJWTPayload): string {
  const { aud: audience } = token;

  if (!audience) {
    throw new Error('The token must have "aud"');
  }

  const targetSet = new Set(['.default']);

  token.scp && targetSet.add(token.scp);

  return Array.from(targetSet.values())
    .map(target => `${audience}/${target}`)
    .join(' ');
}

const currentAccessTokenKey: string | undefined = Array.from(accessTokenMap.entries()).find(
  ([_key, value]) =>
    value.client_id === jwt.appid &&
    value.credential_type === 'AccessToken' &&
    // We are not checking "realm" because it was not filled sometimes in the msal_token_cache.json.
    value.target === getAccessTokenTarget(jwt) &&
    value.token_type === 'Bearer'
)?.[0];

const currentAccessToken: MSALTokenCacheAccessToken | undefined = currentAccessTokenKey
  ? accessTokenMap.get(currentAccessTokenKey)
  : undefined;
const currentHomeAccountID: string | undefined = currentAccessTokenKey?.split(`-${ENVIRONMENT}-accesstoken-`)[0];

const currentAccountKey: string | undefined = currentHomeAccountID
  ? Array.from(accountMap.entries()).find(([_key, value]) => value.home_account_id === currentHomeAccountID)?.[0]
  : undefined;

const currentAccount = currentAccountKey ? accountMap.get(currentAccountKey) : undefined;

const environment = currentAccessToken?.environment ?? ENVIRONMENT;
const homeAccountID = currentHomeAccountID ?? getHomeAccountIdFromToken(jwt);
const realm = currentAccessToken?.realm ?? getRealmFromToken(jwt);

/**
 * Username specified in the token. Best-effort.
 *
 * Must match between `msal_token_cache.json/Account{}/username` and `azureProfile.json/subscriptions[]/user/name`.
 */
const username = getUsernameFromToken(jwt);

accessTokenMap.set(currentAccessTokenKey ?? generateAccessTokenKey(jwt, homeAccountID), {
  cached_at: `${~~(Date.now() / 1000)}`,
  client_id: AZ_CLI_CLIENT_ID,
  credential_type: 'AccessToken',
  environment,
  expires_on: `${jwt.exp}`,
  extended_expires_on: `${jwt.exp}`,
  home_account_id: homeAccountID,
  realm,
  secret: ACCESS_TOKEN,
  target: getAccessTokenTarget(jwt),
  token_type: 'Bearer'
} satisfies OurMSALTokenCacheAccessToken);

accountMap.set(currentAccountKey ?? generateAccountKey(jwt, homeAccountID), {
  account_source: 'urn:ietf:params:oauth:grant-type:device_code',
  authority_type: 'MSSTS',
  ...(currentAccount as OurMSALTokenCacheAccount | undefined),
  environment,
  home_account_id: homeAccountID,
  local_account_id: getLocalAccountIdFromToken(jwt),
  realm,
  username
} satisfies OurMSALTokenCacheAccount);

tokenCache.AccessToken = Object.fromEntries(accessTokenMap);
tokenCache.Account = Object.fromEntries(accountMap);

const azureProfile = JSON.parse((await readFile(AZURE_PROFILE_PATH, 'utf8')).replace(/^\uFEFF/u, '')) as AzureProfile;

const subscriptions = azureProfile.subscriptions ?? [];

const subscriptionIndex = subscriptions.findIndex(
  value => value.id === SUBSCRIPTION_ID && value.user.name === username
);
const subscriptionEntry = subscriptions[subscriptionIndex];

subscriptions.splice(~subscriptionIndex ? subscriptionIndex : Infinity, ~subscriptionIndex ? 1 : 0, {
  environmentName: 'AzureCloud',
  id: SUBSCRIPTION_ID,
  isDefault: false,
  name: '<Subscription name>',
  state: 'Enabled',
  tenantId: realm,
  user: {
    name: username, // Must match `msal_token_cache.json/Account{}/username`
    type: 'user' // Must be "servicePrincipal" or "user"
  },
  ...(subscriptionEntry as OurAzureProfileSubscription | undefined)
});

azureProfile.subscriptions = subscriptions;

await Promise.all([
  writeFile(AZURE_PROFILE_PATH, JSON.stringify(azureProfile, null, 2)),
  writeFile(MSAL_TOKEN_CACHE_PATH, JSON.stringify(tokenCache, null, 2))
]);
