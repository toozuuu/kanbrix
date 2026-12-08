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

- [ ] Backend: `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings`, and `cargo test --locked` pass
- [ ] Frontend: `npm run lint` (0 errors, 0 warnings), `npm test`, and `npm run build` pass
- [ ] SQLx offline cache updated (`.\scripts\sqlx-prepare.ps1` / `make sqlx-prepare`) if queries or migrations changed
- [ ] OpenAPI client regenerated (`npm run generate:api`) if API DTOs or routes changed
- [ ] Screenshots or screen recording attached for visible UI changes
