# Alpha Scouts OS — V0.1 Development

Local, single-user development slice; synthetic data only. Not production-ready. Never expose the local server publicly or use real minors’ information.

## تشغيل النسخة التجريبية
Install Node.js 22.13+; run `npm test` then `npm start` and open http://127.0.0.1:3000. No third-party dependencies. SQLite is experimental in Node 22.

## Scope
Bilingual RTL/LTR, light/dark theme, units, membership, activities, manual attendance, tasks, local dashboard and audit. Neon foundation is separate and not connected to the local demo. Authentication, scoped permissions, official RACI, finance and production deployment remain incomplete.

## Cloud foundation
Neon development project alpha-scouts-os, database asos; 16 tables with RLS enabled but no runtime policies. Do not expose database credentials. Target architecture remains Next.js/TypeScript + PostgreSQL + Vercel. Vercel project creation was denied (403); no deployment.
