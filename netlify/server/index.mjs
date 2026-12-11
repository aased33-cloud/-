import { createServer } from 'node:http';
// Netlify serves the public directory separately; all API routes retain Express behavior.
process.env.NODE_ENV = 'production';
process.env.NETLIFY_AUTH_PROTECTION = '1';
const { default: app } = await import('../../server.js');
export default createServer(app);
