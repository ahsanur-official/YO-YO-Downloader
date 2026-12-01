import cors from 'cors';
import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { apiRouter } from './server/routes/api.ts';
import { detectBinaries, ensureBinariesReady } from './server/utils/binaries.ts';
import { startCleanupScheduler } from './server/utils/cleanup.ts';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Allow cross-origin frontends (e.g. Vercel/Netlify) by default; restrict when CORS_ORIGIN is set
  const allowedOrigins = (process.env.CORS_ORIGIN || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin.replace(/\/+$/, ''))) {
          callback(null, true);
        } else {
          callback(new Error('Origin not allowed by CORS'));
        }
      },
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type'],
    }),
  );

  // Strict request body limit for safety
  app.use(express.json({ limit: '64kb' }));
  app.use(express.urlencoded({ extended: false, limit: '32kb' }));

  // Mount API routes
  app.use('/api', apiRouter);

  // Start automatic 30-minute temporary file cleanup scheduler
  startCleanupScheduler();

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir, { index: 'index.html' }));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api/')) {
          next();
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  // Fallback JSON error handler for malformed payloads
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = (err as { status?: number }).status || 400;
    res.status(status).json({
      error: status === 413 ? 'Request body is too large.' : err.message || 'Bad request.',
      code: status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST',
    });
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    const bins = detectBinaries();
    console.log(
      `YO YO Downloader server listening on http://0.0.0.0:${PORT} (${IS_PROD ? 'production' : 'development'}) | yt-dlp: ${bins.hasYtdlp ? 'ready' : 'bootstrapping...'} | ffmpeg: ${bins.hasFfmpeg ? 'ready' : 'bootstrapping...'} | aria2c: ${bins.hasAria2c ? 'ready' : 'optional'}`,
    );
    if (!bins.hasYtdlp || !bins.hasFfmpeg) {
      void ensureBinariesReady().then((updated) => {
        console.log(
          `[binaries] Bootstrap finished | yt-dlp: ${updated.hasYtdlp ? updated.ytdlpPath : 'missing'} | ffmpeg: ${updated.hasFfmpeg ? updated.ffmpegPath : updated.ffmpegUnavailableReason || 'missing'}`,
        );
      });
    }
  });
}

void startServer();
