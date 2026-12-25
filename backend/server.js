require('./loadEnv');
const express = require('express');
const cors = require('cors');
const path = require('path');
const { createRateLimitMiddleware } = require('./utils/rateLimiter');
const { router: authRouter } = require('./routes/auth');
const studentRouter = require('./routes/students');
const facultyRouter = require('./routes/faculty');
const otpRouter = require('./routes/otp');
const qrRouter = require('./routes/qr');
const attendanceRouter = require('./routes/attendance');
const locationRouter = require('./routes/location');
const leavesRouter = require('./routes/leaves');
const syncRouter = require('./routes/sync');
const noticesRouter = require('./routes/notices');
const rulesRouter = require('./routes/rules');
const subjectsRouter = require('./routes/subjects');
const semestersRouter = require('./routes/semesters');
const departmentsRouter = require('./routes/departments');

const app = express();
const PORT = process.env.PORT || 5000;

// Security headers & restricted CORS policy
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=()');
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

const globalApiLimiter = createRateLimitMiddleware({
  windowMs: 60 * 1000,
  maxRequests: 300,
  keyPrefix: 'global_api_ip',
  message: 'Too many requests. Please slow down and try again shortly.',
  skip: (req) => req.path === '/health' || req.path === '/sync/events' || req.originalUrl.startsWith('/api/sync/events')
});
app.use('/api', globalApiLimiter);

const extraAllowedOrigins = String(process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

const allowedOrigins = new Set([
  process.env.FRONTEND_URL,
  process.env.APP_URL,
  'https://attendance.edumark.app',
  'http://localhost:3050',
  'http://127.0.0.1:3050',
  'http://localhost:5000',
  'http://127.0.0.1:5000',
  ...extraAllowedOrigins
].filter(Boolean));

const isAllowedOrigin = (origin) => {
  if (!origin) return true; // Mobile apps, same-origin, or CLI tools
  if (allowedOrigins.has(origin)) return true;
  if (/^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin)) return true;
  if (process.env.NODE_ENV !== 'production' && /^http:\/\/(?:localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+):3050$/.test(origin)) {
    return true;
  }
  return false;
};

app.use(cors({
  origin: (origin, callback) => {
    if (isAllowedOrigin(origin)) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

// Lightweight health check for pre-warming cold backend instances
app.get('/api/health', (req, res) => {
  res.json({ ok: true, ts: Date.now() });
});

// API Routes
app.use('/api/auth', authRouter);
app.use('/api/students', studentRouter);
app.use('/api/faculty', facultyRouter);
app.use('/api/otp', otpRouter);
app.use('/api/qr', qrRouter);
app.use('/api/attendance', attendanceRouter);
app.use('/api/location', locationRouter);
app.use('/api/leaves', leavesRouter);
app.use('/api/sync', syncRouter);
app.use('/api/notices', noticesRouter);
app.use('/api/rules', rulesRouter);
app.use('/api/subjects', subjectsRouter);
app.use('/api/semesters', semestersRouter);
app.use('/api/departments', departmentsRouter);

// Serve frontend build static files in production
app.use(express.static(path.join(__dirname, '../frontend/dist')));

// Fallback for SPA routing in production
app.get('*', (req, res, next) => {
  // If the request is for an API path, pass it through so it gets a proper API 404
  if (req.path.startsWith('/api')) {
    return next();
  }
  res.sendFile(path.join(__dirname, '../frontend/dist/index.html'));
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Something went wrong on the server' });
});

// Start Server with EADDRINUSE retry (handles brief Windows port release during node --watch restarts)
const server = require('http').createServer(app);

// Configure Keep-Alive timeout higher than reverse proxies (Vite/Nginx)
// to prevent ECONNRESET on reused idle sockets
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

let bindRetries = 0;
const MAX_BIND_RETRIES = 4;

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    if (bindRetries < MAX_BIND_RETRIES) {
      bindRetries += 1;
      console.warn(`Port ${PORT} busy during restart, retrying (${bindRetries}/${MAX_BIND_RETRIES})...`);
      setTimeout(() => {
        try {
          server.close();
        } catch (e) {}
        server.listen(PORT, '0.0.0.0');
      }, 450);
      return;
    }
    console.error(`\n[ERROR] Port ${PORT} is already in use by another running process.`);
    console.error(`Stop the existing server holding port ${PORT} (or close the other terminal), then restart.\n`);
    process.exit(1);
  }
  console.error('Server listen error:', err);
  process.exit(1);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`=================================================`);
  console.log(`  College Attendance Server running on port ${PORT}`);
  console.log(`=================================================`);
});

// Close active keep-alive / SSE connections immediately on shutdown or watch restart
const gracefulShutdown = () => {
  if (typeof server.closeAllConnections === 'function') {
    server.closeAllConnections();
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
};

process.on('SIGINT', gracefulShutdown);
process.on('SIGTERM', gracefulShutdown);
