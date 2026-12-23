# SchoolHub Frontend

Frontend applications for the SchoolHub project.

## Applications

- `portals/`: Shared application for admin, teacher, student and parent.
- Public school website (planned).

## Portal setup

Use Node.js 24.x and run the following from the repository root.

```sh
cd portals
npm ci
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). Use `localhost` consistently
for the portal and local API so the portal origin matches the backend settings.
For later API integration, copy `.env.example` to `.env.local` and set
`VITE_API_BASE_URL` to the public API URL including `/api/v1`. Keep credentials
out of Vite environment variables.

Run `npm run lint` and `npm run build` from `portals/`.

## Branches

- main: Stable, mentor-approved code.
- develop: Shared development branch.
- feature/*: Individual feature development.
- fix/*: Bug fixes.

## Development Rules

- Do not push directly to main after initialization.
- Create feature branches from develop.
- Test changes before creating a pull request.
- Obtain a code review before merging.
- Never commit credentials or environment secrets.
