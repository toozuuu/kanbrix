## Summary

<!-- Briefly describe what this PR changes and why. -->

## Related Issue

<!-- Closes #123 -->

## Type of Change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor / chore
- [ ] Documentation

## Checklist

- [ ] Backend: `cargo fmt -- --check`, `cargo clippy -- -D warnings`, and `cargo test` pass
- [ ] Frontend: `npm run lint`, `npm test`, and `npm run build` pass
- [ ] SQLx offline cache updated (`.\scripts\sqlx-prepare.ps1` / `make sqlx-prepare`) if queries or migrations changed
- [ ] OpenAPI client regenerated (`npm run generate:api`) if API DTOs or routes changed
- [ ] Screenshots or screen recording attached for visible UI changes
