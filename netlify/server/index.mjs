// Declare external runtime packages for Netlify's server dependency tracer.
import 'express';
import 'express-session';
import 'helmet';
import 'express-rate-limit';
import 'bcryptjs';
import 'pg';
import 'connect-pg-simple';
import 'exceljs';
import 'jszip';
import 'multer';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
// Netlify serves the public directory separately; all API routes retain Express behavior.
process.env.NODE_ENV = 'production';
process.env.NETLIFY_AUTH_PROTECTION = '1';
process.env.NETLIFY_ROSTER_TEMPLATE = resolve(import.meta.dirname, '../../templates/blank-roster.xlsx');
const { default: app } = await import('../../server.js');
export default createServer(app);
