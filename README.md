# `azure-cli-inject-access-token`

Preloads access token into Azure CLI (Linux only).

## Background

Azure CLI only supports a handful of authentication, including interactive, managed identity, service principal. However, it does not support preauthenticated access token.

This package is to preload the access token into the token cache of Azure CLI.

## How to use?

```
npx azure-cli-inject-access-token \
  --access-token <access token> \
  --subscription-id <subscription id>
```

## Behaviors

## Contributions

Like us? [Star](https://github.com/compulim/azure-cli-inject-access-token/stargazers) us.

Want to make it better? [File](https://github.com/compulim/azure-cli-inject-access-token/issues) us an issue.

Don't like something you see? [Submit](https://github.com/compulim/azure-cli-inject-access-token/pulls) a pull request.
