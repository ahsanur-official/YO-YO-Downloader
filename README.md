# YO YO Downloader — Full-Stack Video & Audio Downloader (PWA)

YO YO Downloader is an installable Progressive Web App (PWA) built with **React, TypeScript, Tailwind CSS, Framer Motion, Node.js, and Express**, powered by **yt-dlp** and **FFmpeg**.

## Run Locally

```bash
cp .env.example .env
npm install
npm run dev
```

Open `http://localhost:3000`.

## Deploy with Vercel + Docker Backend

Vercel hosts the static Vite PWA frontend (`vercel.json` is preconfigured for Vite builds, PWA service workers, and SPA routing). Because Vercel Serverless Functions cannot run `yt-dlp`, `FFmpeg`, or long-running SSE streams, deploy the Docker backend to **Railway**, **Render**, or a **VPS** and connect them:

1. **Deploy Backend (Railway / Render / VPS)** using the included `Dockerfile`:
   - Set `CORS_ORIGIN=https://your-yoyo-app.vercel.app`
   - Optional for YouTube on cloud IPs: set `YTDLP_COOKIES_B64` (base64-encoded Netscape `cookies.txt`) or `YTDLP_PROXY`
2. **Deploy Frontend on Vercel**:
   - Import the repo in Vercel (`vercel.json` auto-configures `npm run build` and `dist`)
   - Add environment variable: `VITE_API_BASE_URL=https://your-backend-url.up.railway.app`
   - Redeploy — your app is live and installable as a mobile/desktop PWA!
