# Contributing

Thank you for helping with WireStock. Bug reports, ideas and pull requests are
welcome.

## Before you start

- For anything bigger than a small fix, open an issue first so we can agree on
  the approach before you spend time on it.
- Security problems go through the private channel in [SECURITY.md](SECURITY.md),
  not through issues.

## Development

Everything runs in Docker; see [README.md](README.md#development) for the
quickstart.

```bash
docker compose exec wirestock_dev sh -c 'cd /workspace && npm test'
docker compose exec wirestock_dev sh -c 'cd /workspace && npm run lint && npm run typecheck && npm run format:check'
```

Every pull request must pass lint, Prettier, the type check and the tests (the
CI runs them). Add or adjust tests for what you change.

## Guidelines

- Code, comments and commit messages are in English; commit messages are
  short lowercase sentences.
- Texts exist in German and English, in the web app
  (`apps/web/src/locales/`), the mobile app (`apps/mobile/src/i18n/`) and the
  mails (`apps/server/src/templates/`).
- Every GraphQL resolver and REST route checks access through the policies in
  `apps/server/src/graphql/policies/`; add tests for who may and who may not.
- The UI uses [WireLayer](https://github.com/WireCore/WireLayer) components
  (`@wirecore/wirelayer-*`, always the latest release).

## License

By contributing you agree that your contribution is licensed under the
[GNU AGPL v3](LICENSE), like the rest of the project.

Every commit carries a `Signed-off-by` line (`git commit -s`). With it you
confirm the [Developer Certificate of Origin](https://developercertificate.org):
you wrote the change yourself, or it is based on work under a compatible open
source license, and you have the right to contribute it under the AGPL. To add
it afterwards: `git commit --amend -s` for the last commit,
`git rebase --signoff <base>` for several, then push with `--force-with-lease`.
