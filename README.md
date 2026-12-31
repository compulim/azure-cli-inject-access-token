# `azure-cli-inject-access-token`

Preloads access token into [Azure CLI](https://github.com/Azure/azure-cli) and [Microsoft Authentication Library (MSAL)](https://learn.microsoft.com/en-us/entra/identity-platform/msal-overview) on Linux.

## Background

> Access token is a critical security key to your system. Before using this tool, please review our code and pin down to a specific version.

Azure CLI only supports a handful of authentication, including interactive, managed identity, service principal, etc. However, it does not support access token.

This package preloads the access token into the MSAL token cache of Azure CLI. When an access token is needed, Azure CLI will read from the MSAL token cache if it is available. Thus, it will read the preloaded access token.

Every access token has a relatively short expiry. Make sure to preload a new access token when it is close to expiry.

## How to use?

> Prerequisite: [install Azure CLI](https://learn.microsoft.com/en-us/cli/azure/install-azure-cli?view=azure-cli-latest) and **run it once** for initialization.

Get an access token via Azure SDK or by running `az account get-access-token`.

Then, run the following command.

```
npx azure-cli-inject-access-token@<version> \
  --access-token <access token> \
  --subscription <subscription id>
```

## Behaviors

### What files and sections are being touched?

- `~/.azure/azureProfile.json`, contains list of subscriptions
   - The `subscriptions` array will be updated
   - Others will be kept as-is
- `~/.azure/msal_token_store.json` contains access token, account information, ID token, refresh token, etc.
   - The `Account` map will be updated
   - The `AccessToken` map will be updated
   - Others will be kept as-is

### Why subscription ID is required?

`~/.azure/azureProfile.json` stores all subscriptions. However, the subscription ID is not available in the access token.

The subscription ID is used by MSAL consumer to find the access token given a subscription ID.

### Error message saying `azureProfile.json` is not found

After Azure CLI is installed, run it once. It will initialize the `~/.azure` folder.

### Does it support AZURE_CONFIG_DIR environment variable?

Yes. If not specified, it defaults to `~/.azure`.

### Does it works with [AzCopy](https://learn.microsoft.com/en-us/azure/storage/common/storage-use-azcopy-v10)?

Yes.

1. Run `az account get-access-token --scope https://storage.azure.com/.default` to obtain an access token with Storage Account scope
2. Run `npx azure-cli-inject-access-token@<version> ...` to preload the access token into MSAL token cache
3. Run `AZCOPY_AUTO_LOGIN_TYPE=AZCLI azcopy sync ...` to instruct AzCopy to read access token from Azure CLI

### What scenarios are supported?

Azure CLI and MSAL support many scenarios. However, due to limited resources, we are not able to test every scenario.

The followings are our core scenarios:

- Obtaining the access token
   - Access token from `az account get-access-token` with optional scope
   - Access token from Azure SDK for JavaScript
      - `new ManagedIdentityCredential(...).getToken()` with optional scope
   - Access token obtained from interactive login
   - Access token obtained from user-managed identity
- Using the access token
   - Azure Resource Manager (ARM) scope (both https://management.azure.com/.default and https://management.core.windows.net/.default)
      - `az account list` to list all subscriptions
      - `az deployment` to deploy Bicep
   - Storage Account scope (https://storage.azure.com/.default)
      - [AzCopy](https://learn.microsoft.com/en-us/azure/storage/common/storage-use-azcopy-v10)

### Does it support refresh token?

No. However, the MSAL token cache contains refresh token section and this could be doable.

However, obtaining a refresh token is not trivial and has greater security implications. Thus, we have no plans to work on this.

### Why do I need to run Azure CLI once?

Azure CLI will initialize the `~/.azure` folder with correct permission settings.

## Prior arts

- https://github.com/Azure/azure-cli/issues/16459
   - The feature request has been opened since 2021 but no active development
- https://github.com/BastienFaure/azure-token-login
   - It is locked down to specific version of Azure CLI, cloud environment, scope, etc.
   - It does not work with AzCopy

## Contributions

Like us? [Star](https://github.com/compulim/azure-cli-inject-access-token/stargazers) us.

Want to make it better? [File](https://github.com/compulim/azure-cli-inject-access-token/issues) us an issue.

Don't like something you see? [Submit](https://github.com/compulim/azure-cli-inject-access-token/pulls) a pull request.
