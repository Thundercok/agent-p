## Summary

<!-- Briefly describe what changed and why. -->

## Area

- [ ] Web Desk (`src/`, `server/`, `server.ts`)
- [ ] Agent-P Core (`agent_p_core/`)
- [ ] Native macOS Desktop / CLI (`agent_p/`, `packaging/`, `tools/`)
- [ ] CI/CD & Documentation (`.github/`, `README.md`, `docs/`)

## Verification

- [ ] `bun run lint` (`tsc --noEmit`)
- [ ] `bun run test`
- [ ] `bun run build` and production server health check (`node server.ts`)
- [ ] Relevant Python tests (`pytest -q`)
- [ ] Verified in light and dark themes (if UI changed)
